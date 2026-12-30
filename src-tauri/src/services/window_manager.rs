use tauri::{LogicalSize, Monitor, PhysicalPosition, Position, Size, WebviewWindow};
use tracing::warn;

use crate::database::Database;
use crate::error::{AppError, AppResult};
use crate::models::UserSettings;

const MIN_WINDOW_WIDTH: u32 = 280;
const MIN_WINDOW_HEIGHT: u32 = 190;
const DEFAULT_MARGIN_LOGICAL: f64 = 24.0;
const EDGE_CLAMP_MARGIN_LOGICAL: f64 = 8.0;
const TASKBAR_RESERVE_LOGICAL: f64 = 48.0;

/// Returns the default logical (width, height) for the given window mode and compact widget preset.
pub fn default_size_for_mode(mode: &str, widget_size: &str) -> (u32, u32) {
    match mode {
        "expanded" => (432, 670),
        "detail" => (1040, 730),
        _ => match widget_size {
            "small" => (300, 196),
            "large" => (390, 266),
            _ => (344, 236),
        },
    }
}

fn resolve_restore_size(settings: &UserSettings) -> (u32, u32) {
    let default = default_size_for_mode(&settings.window_mode, &settings.widget_size);
    match settings.window_mode.as_str() {
        "expanded" => {
            if let (Some(w), Some(h)) = (settings.window_width, settings.window_height) {
                if (360..=760).contains(&w) && (460..=1100).contains(&h) {
                    return (w, h);
                }
            }
            default
        }
        "detail" => {
            if let (Some(w), Some(h)) = (settings.window_width, settings.window_height) {
                if (760..=2200).contains(&w) && (540..=1400).contains(&h) {
                    return (w, h);
                }
            }
            default
        }
        _ => default,
    }
}

fn clamp_logical_size_to_monitor(width: u32, height: u32, monitor: &Monitor) -> (u32, u32) {
    let scale = monitor.scale_factor().max(0.5);
    let mon_logical_w = (monitor.size().width as f64 / scale).floor() as u32;
    let mon_logical_h = (monitor.size().height as f64 / scale).floor() as u32;

    let max_w = mon_logical_w
        .saturating_sub((EDGE_CLAMP_MARGIN_LOGICAL * 2.0) as u32)
        .max(MIN_WINDOW_WIDTH);
    let max_h = mon_logical_h
        .saturating_sub(TASKBAR_RESERVE_LOGICAL as u32)
        .max(MIN_WINDOW_HEIGHT);

    (
        width.clamp(MIN_WINDOW_WIDTH, max_w),
        height.clamp(MIN_WINDOW_HEIGHT, max_h),
    )
}

fn clamp_position_to_monitor(
    x: i32,
    y: i32,
    phys_w: i32,
    phys_h: i32,
    monitor: &Monitor,
) -> (i32, i32) {
    let pos = monitor.position();
    let size = monitor.size();
    let scale = monitor.scale_factor().max(0.5);

    let mx = pos.x;
    let my = pos.y;
    let mw = size.width as i32;
    let mh = size.height as i32;

    let taskbar_reserve = (TASKBAR_RESERVE_LOGICAL * scale).round() as i32;
    let usable_h = (mh - taskbar_reserve).max(phys_h.min(mh));

    let max_x = (mx + mw - phys_w).max(mx);
    let max_y = (my + usable_h - phys_h).max(my);

    (x.clamp(mx, max_x), y.clamp(my, max_y))
}

fn find_monitor_containing_point(
    monitors: &[Monitor],
    x: i32,
    y: i32,
) -> Option<&Monitor> {
    if x <= -10_000 || y <= -10_000 {
        return None;
    }

    // Require the window's top-left anchor to fall inside an active monitor with a reachable grab region.
    monitors.iter().find(|m| {
        let pos = m.position();
        let size = m.size();
        let scale = m.scale_factor().max(0.5);
        let grab_pad = (40.0 * scale).round() as i32;
        let mx = pos.x;
        let my = pos.y;
        let mw = size.width as i32;
        let mh = size.height as i32;

        x >= mx - grab_pad
            && x <= mx + mw - grab_pad
            && y >= my - grab_pad
            && y <= my + mh - grab_pad
    })
}

/// Restores window size, multi-monitor safe physical position, and always-on-top state from settings.
pub fn restore_window_bounds(window: &WebviewWindow, settings: &UserSettings) -> AppResult<()> {
    let desired = resolve_restore_size(settings);
    let monitors = window.available_monitors().unwrap_or_default();

    let saved_coords = match (settings.window_x, settings.window_y) {
        (Some(x), Some(y)) if x > -10_000 && y > -10_000 => Some((x, y)),
        _ => None,
    };

    let matched_monitor = saved_coords
        .and_then(|(x, y)| find_monitor_containing_point(&monitors, x, y).cloned());

    let primary_or_first = window
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| monitors.first().cloned());

    if let Some(monitor) = matched_monitor.as_ref().or(primary_or_first.as_ref()) {
        let (logical_w, logical_h) = clamp_logical_size_to_monitor(desired.0, desired.1, monitor);
        let scale = monitor.scale_factor().max(0.5);
        let phys_w = (logical_w as f64 * scale).round() as i32;
        let phys_h = (logical_h as f64 * scale).round() as i32;

        let (target_x, target_y) = if matched_monitor.is_some() {
            let (sx, sy) = saved_coords.unwrap_or((monitor.position().x, monitor.position().y));
            clamp_position_to_monitor(sx, sy, phys_w, phys_h, monitor)
        } else {
            // Default position: top-right of primary monitor with 24px logical margin
            let margin = (DEFAULT_MARGIN_LOGICAL * scale).round() as i32;
            let mx = monitor.position().x;
            let my = monitor.position().y;
            let mw = monitor.size().width as i32;
            let raw_x = (mx + mw - phys_w - margin).max(mx + margin);
            let raw_y = my + margin;
            clamp_position_to_monitor(raw_x, raw_y, phys_w, phys_h, monitor)
        };

        // Move to target monitor first so DPI scaling matches the destination monitor, then resize and refine position.
        if let Err(err) = window.set_position(Position::Physical(PhysicalPosition::new(
            target_x, target_y,
        ))) {
            warn!("Failed to pre-position window on target monitor: {}", err);
        }

        window
            .set_size(Size::Logical(LogicalSize::new(
                logical_w as f64,
                logical_h as f64,
            )))
            .map_err(|e| AppError::Window(format!("设置窗口尺寸失败: {}", e)))?;

        window
            .set_position(Position::Physical(PhysicalPosition::new(
                target_x, target_y,
            )))
            .map_err(|e| AppError::Window(format!("设置窗口位置失败: {}", e)))?;
    } else {
        window
            .set_size(Size::Logical(LogicalSize::new(
                desired.0.max(MIN_WINDOW_WIDTH) as f64,
                desired.1.max(MIN_WINDOW_HEIGHT) as f64,
            )))
            .map_err(|e| AppError::Window(format!("设置窗口尺寸失败: {}", e)))?;
        let _ = window.center();
    }

    window
        .set_always_on_top(settings.always_on_top)
        .map_err(|e| AppError::Window(format!("设置窗口置顶状态失败: {}", e)))?;

    Ok(())
}

/// Saves the window's current physical (x, y) position and logical (width, height) into SQLite settings.
pub fn save_window_bounds(window: &WebviewWindow, db: &Database) -> AppResult<()> {
    if window.is_minimized().unwrap_or(false) {
        return Ok(());
    }

    let pos = window
        .outer_position()
        .map_err(|e| AppError::Window(format!("读取窗口位置失败: {}", e)))?;
    if pos.x <= -10_000 || pos.y <= -10_000 {
        return Ok(());
    }

    let size = window
        .inner_size()
        .map_err(|e| AppError::Window(format!("读取窗口尺寸失败: {}", e)))?;
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let logical_w = (size.width as f64 / scale).round() as u32;
    let logical_h = (size.height as f64 / scale).round() as u32;

    if logical_w < 200 || logical_h < 140 {
        return Ok(());
    }

    let mut settings = db.get_settings()?;
    let changed = settings.window_x != Some(pos.x)
        || settings.window_y != Some(pos.y)
        || settings.window_width != Some(logical_w)
        || settings.window_height != Some(logical_h);

    if changed {
        settings.window_x = Some(pos.x);
        settings.window_y = Some(pos.y);
        settings.window_width = Some(logical_w);
        settings.window_height = Some(logical_h);
        db.save_settings(&settings)?;
    }

    Ok(())
}

/// Smoothly switches window mode/size and clamps position inside the current monitor so expanding never clips off-screen.
pub fn apply_window_mode(
    window: &WebviewWindow,
    mode: &str,
    width: Option<u32>,
    height: Option<u32>,
) -> AppResult<()> {
    let (default_w, default_h) = default_size_for_mode(mode, "medium");
    let requested_w = width.unwrap_or(default_w).max(MIN_WINDOW_WIDTH);
    let requested_h = height.unwrap_or(default_h).max(MIN_WINDOW_HEIGHT);

    let current_pos = window.outer_position().ok();
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .or_else(|| window.available_monitors().ok().and_then(|m| m.into_iter().next()));

    let (target_w, target_h) = if let Some(ref mon) = monitor {
        clamp_logical_size_to_monitor(requested_w, requested_h, mon)
    } else {
        (requested_w, requested_h)
    };

    window
        .set_size(Size::Logical(LogicalSize::new(
            target_w as f64,
            target_h as f64,
        )))
        .map_err(|e| AppError::Window(format!("切换窗口尺寸失败: {}", e)))?;

    if let Some(mon) = monitor {
        let scale = mon.scale_factor().max(0.5);
        let phys_w = (target_w as f64 * scale).round() as i32;
        let phys_h = (target_h as f64 * scale).round() as i32;

        let cur = current_pos.or_else(|| window.outer_position().ok());
        if let Some(pos) = cur {
            if pos.x > -10_000 && pos.y > -10_000 {
                let (clamped_x, clamped_y) =
                    clamp_position_to_monitor(pos.x, pos.y, phys_w, phys_h, &mon);
                if clamped_x != pos.x || clamped_y != pos.y {
                    window
                        .set_position(Position::Physical(PhysicalPosition::new(
                            clamped_x, clamped_y,
                        )))
                        .map_err(|e| AppError::Window(format!("调整窗口边界位置失败: {}", e)))?;
                }
            }
        }
    }

    Ok(())
}
