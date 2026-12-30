use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{ColorType, ImageEncoder};
use tracing::{info, warn};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::models::{WallpaperConfigPatch, WallpaperProfile, WallpaperStatus};

pub const RENDER_STRATEGY_LABEL: &str =
    "Windows 原生桌面壁纸 API (SystemParametersInfoW) + 独立零常驻渲染引擎（稳定兼容 Win10/11 多屏且避免 WorkerW 注入风险）";

/// Abstraction over OS wallpaper operations so production uses Win32 `SystemParametersInfoW`
/// and unit tests use `MockWallpaperAdapter` without ever mutating the host desktop wallpaper.
pub trait WallpaperSystemAdapter: Send + Sync {
    fn get_current_wallpaper(&self) -> AppResult<Option<String>>;
    fn set_wallpaper(&self, path: &Path) -> AppResult<()>;
}

/// Native Windows wallpaper adapter powered by `SystemParametersInfoW`.
/// On non-Windows targets, provides a clean no-op stub for cross-platform compilation.
#[derive(Debug, Default)]
pub struct WindowsWallpaperAdapter;

impl WindowsWallpaperAdapter {
    pub fn new() -> Self {
        Self
    }
}

#[cfg(windows)]
fn normalize_win32_wallpaper_path(path: &Path) -> String {
    if path.as_os_str().is_empty() {
        return String::new();
    }
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    };
    let s = abs.to_string_lossy().into_owned();
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", unc)
    } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        s
    }
}

#[cfg(windows)]
impl WallpaperSystemAdapter for WindowsWallpaperAdapter {
    fn get_current_wallpaper(&self) -> AppResult<Option<String>> {
        use std::ffi::c_void;
        use windows::Win32::UI::WindowsAndMessaging::{
            SystemParametersInfoW, SPI_GETDESKWALLPAPER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        };

        let mut buffer = vec![0u16; 1024];
        unsafe {
            SystemParametersInfoW(
                SPI_GETDESKWALLPAPER,
                buffer.len() as u32,
                Some(buffer.as_mut_ptr() as *mut c_void),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
        }
        .map_err(|err| {
            AppError::ExternalService(format!(
                "调用 Windows SPI_GETDESKWALLPAPER 读取当前壁纸失败: {}",
                err
            ))
        })?;

        let nul_pos = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
        let decoded = String::from_utf16_lossy(&buffer[..nul_pos]);
        let trimmed = decoded.trim();
        if trimmed.is_empty() {
            Ok(None)
        } else {
            Ok(Some(trimmed.to_string()))
        }
    }

    fn set_wallpaper(&self, path: &Path) -> AppResult<()> {
        use std::ffi::{c_void, OsStr};
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::UI::WindowsAndMessaging::{
            SystemParametersInfoW, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_SETDESKWALLPAPER,
        };

        let normalized = normalize_win32_wallpaper_path(path);
        let wide: Vec<u16> = OsStr::new(&normalized)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        unsafe {
            SystemParametersInfoW(
                SPI_SETDESKWALLPAPER,
                0,
                Some(wide.as_ptr() as *mut c_void),
                SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
            )
        }
        .map_err(|err| {
            AppError::ExternalService(format!(
                "调用 Windows SPI_SETDESKWALLPAPER 设置壁纸失败 ({}): {}",
                normalized, err
            ))
        })?;

        Ok(())
    }
}

#[cfg(not(windows))]
impl WallpaperSystemAdapter for WindowsWallpaperAdapter {
    fn get_current_wallpaper(&self) -> AppResult<Option<String>> {
        Ok(None)
    }

    fn set_wallpaper(&self, _path: &Path) -> AppResult<()> {
        Ok(())
    }
}

#[derive(Debug, Clone)]
struct WallpaperRuntime {
    active: bool,
    paused: bool,
    auto_switch: bool,
    low_power: bool,
    restore_on_exit: bool,
    original_wallpaper_path: Option<String>,
    original_captured: bool,
    current_applied_path: Option<String>,
    active_profile_id: Option<i64>,
    last_scene_key: Option<String>,
    pending_scene: Option<(String, String)>,
}

impl Default for WallpaperRuntime {
    fn default() -> Self {
        Self {
            active: false,
            paused: false,
            auto_switch: true,
            low_power: false,
            restore_on_exit: true,
            original_wallpaper_path: None,
            original_captured: false,
            current_applied_path: None,
            active_profile_id: None,
            last_scene_key: None,
            pending_scene: None,
        }
    }
}

/// Independent native dynamic wallpaper manager with isolated runtime state and zero background resident loops.
pub struct WallpaperManager {
    inner: Mutex<WallpaperRuntime>,
    output_dir: PathBuf,
    adapter: Arc<dyn WallpaperSystemAdapter>,
}

impl WallpaperManager {
    /// Creates a production `WallpaperManager` storing rendered wallpapers under `output_dir`
    /// (which should reside inside the application data directory, e.g. `<db_dir>/wallpapers`).
    pub fn new(output_dir: PathBuf) -> Self {
        Self::with_adapter(output_dir, Arc::new(WindowsWallpaperAdapter::new()))
    }

    /// Creates a `WallpaperManager` backed by a custom `WallpaperSystemAdapter` (e.g. `MockWallpaperAdapter` in tests).
    pub fn with_adapter(output_dir: PathBuf, adapter: Arc<dyn WallpaperSystemAdapter>) -> Self {
        Self {
            inner: Mutex::new(WallpaperRuntime::default()),
            output_dir,
            adapter,
        }
    }

    pub fn output_dir(&self) -> &Path {
        &self.output_dir
    }

    fn lock_runtime(&self) -> MutexGuard<'_, WallpaperRuntime> {
        self.inner.lock().unwrap_or_else(|poisoned| {
            warn!("WallpaperManager mutex was poisoned; recovering state");
            poisoned.into_inner()
        })
    }

    fn build_status(
        runtime: &WallpaperRuntime,
        profiles: Vec<WallpaperProfile>,
        monitor_count: usize,
    ) -> WallpaperStatus {
        WallpaperStatus {
            active: runtime.active,
            paused: runtime.paused,
            auto_switch: runtime.auto_switch,
            low_power: runtime.low_power,
            restore_on_exit: runtime.restore_on_exit,
            original_wallpaper_path: runtime.original_wallpaper_path.clone(),
            current_applied_path: runtime.current_applied_path.clone(),
            active_profile_id: runtime.active_profile_id,
            last_scene_key: runtime.last_scene_key.clone(),
            monitor_count,
            render_strategy: RENDER_STRATEGY_LABEL.to_string(),
            profiles,
        }
    }

    pub fn status(&self, profiles: Vec<WallpaperProfile>, monitor_count: usize) -> WallpaperStatus {
        let runtime = self.lock_runtime();
        Self::build_status(&runtime, profiles, monitor_count)
    }

    /// Applies the best matching wallpaper (or an explicitly requested profile) for `(scene, phase)`.
    ///
    /// - Captures `original_wallpaper_path` strictly on first activation and never overwrites it on subsequent switches.
    /// - For `custom_image` profiles, verifies the user's file exists and passes it directly without modifying or copying over it.
    /// - For `procedural_weather` profiles, renders an atmospheric PNG atomically inside `output_dir`.
    pub fn apply_for_scene(
        &self,
        scene: &str,
        phase: &str,
        profiles: &[WallpaperProfile],
        requested_profile_id: Option<i64>,
        monitor_count: usize,
    ) -> AppResult<WallpaperStatus> {
        let mut runtime = self.lock_runtime();
        let norm_scene = normalize_scene(scene);
        let norm_phase = normalize_phase(phase);

        // If already active & paused and this is not an explicit profile override, defer until resumed.
        if runtime.active && runtime.paused && requested_profile_id.is_none() {
            runtime.pending_scene = Some((norm_scene.to_string(), norm_phase.to_string()));
            return Ok(Self::build_status(&runtime, profiles.to_vec(), monitor_count));
        }

        self.apply_locked(
            &mut runtime,
            norm_scene,
            norm_phase,
            profiles,
            requested_profile_id,
        )?;

        Ok(Self::build_status(&runtime, profiles.to_vec(), monitor_count))
    }

    /// Convenience hook for automatic weather refresh pipelines: only applies when dynamic wallpaper
    /// is currently active and `auto_switch` is enabled. If paused, queues the latest scene for resume.
    pub fn sync_for_weather_if_auto(
        &self,
        scene: &str,
        phase: &str,
        profiles: &[WallpaperProfile],
        monitor_count: usize,
    ) -> AppResult<Option<WallpaperStatus>> {
        let mut runtime = self.lock_runtime();
        if !runtime.active || !runtime.auto_switch {
            return Ok(None);
        }

        let norm_scene = normalize_scene(scene);
        let norm_phase = normalize_phase(phase);

        if runtime.paused {
            runtime.pending_scene = Some((norm_scene.to_string(), norm_phase.to_string()));
            return Ok(Some(Self::build_status(
                &runtime,
                profiles.to_vec(),
                monitor_count,
            )));
        }

        self.apply_locked(&mut runtime, norm_scene, norm_phase, profiles, None)?;
        Ok(Some(Self::build_status(
            &runtime,
            profiles.to_vec(),
            monitor_count,
        )))
    }

    fn apply_locked(
        &self,
        runtime: &mut WallpaperRuntime,
        norm_scene: &'static str,
        norm_phase: &'static str,
        profiles: &[WallpaperProfile],
        requested_profile_id: Option<i64>,
    ) -> AppResult<()> {
        let selected_profile =
            select_profile(profiles, requested_profile_id, norm_scene, norm_phase)?;

        let (target_path, active_profile_id) = match selected_profile {
            Some(profile) if profile.mode.eq_ignore_ascii_case("custom_image") => {
                let raw_path = profile
                    .image_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        AppError::Validation(format!(
                            "自定义壁纸方案「{}」未指定图片路径",
                            profile.name
                        ))
                    })?;
                let custom_path = PathBuf::from(raw_path);
                if !custom_path.exists() || !custom_path.is_file() {
                    return Err(AppError::NotFound(format!(
                        "自定义壁纸文件不存在或不可读取: {}",
                        custom_path.display()
                    )));
                }
                // Pass user's original custom image path directly — NEVER overwrite or modify it.
                (custom_path, Some(profile.id))
            }
            Some(profile) if profile.mode.eq_ignore_ascii_case("procedural_weather") => {
                fs::create_dir_all(&self.output_dir)?;
                let out_path = self
                    .output_dir
                    .join(format!("weather_live_{}_{}.png", norm_scene, norm_phase));
                render_atmospheric_wallpaper_png(
                    &out_path,
                    norm_scene,
                    norm_phase,
                    runtime.low_power,
                )?;
                (out_path, Some(profile.id))
            }
            Some(profile) => {
                return Err(AppError::Validation(format!(
                    "不支持的壁纸渲染模式: {}",
                    profile.mode
                )));
            }
            None => {
                fs::create_dir_all(&self.output_dir)?;
                let out_path = self
                    .output_dir
                    .join(format!("weather_live_{}_{}.png", norm_scene, norm_phase));
                render_atmospheric_wallpaper_png(
                    &out_path,
                    norm_scene,
                    norm_phase,
                    runtime.low_power,
                )?;
                (out_path, None)
            }
        };

        // Capture original desktop wallpaper strictly once on FIRST activation.
        let freshly_captured = if !runtime.original_captured {
            Some(self.adapter.get_current_wallpaper()?)
        } else {
            None
        };

        self.adapter.set_wallpaper(&target_path)?;

        if let Some(orig) = freshly_captured {
            runtime.original_wallpaper_path = orig;
            runtime.original_captured = true;
        }
        runtime.active = true;
        runtime.paused = false;
        runtime.current_applied_path = Some(target_path.to_string_lossy().to_string());
        runtime.active_profile_id = active_profile_id;
        runtime.last_scene_key = Some(format!("{}_{}", norm_scene, norm_phase));
        runtime.pending_scene = None;

        Ok(())
    }

    pub fn set_paused(
        &self,
        paused: bool,
        profiles: Vec<WallpaperProfile>,
        monitor_count: usize,
    ) -> AppResult<WallpaperStatus> {
        let mut runtime = self.lock_runtime();
        runtime.paused = paused;

        if !paused && runtime.active {
            if let Some((pending_scene, pending_phase)) = runtime.pending_scene.take() {
                let norm_scene = normalize_scene(&pending_scene);
                let norm_phase = normalize_phase(&pending_phase);
                self.apply_locked(&mut runtime, norm_scene, norm_phase, &profiles, None)?;
            }
        }

        Ok(Self::build_status(&runtime, profiles, monitor_count))
    }

    pub fn update_config(
        &self,
        patch: &WallpaperConfigPatch,
        profiles: Vec<WallpaperProfile>,
        monitor_count: usize,
    ) -> WallpaperStatus {
        let mut runtime = self.lock_runtime();
        if let Some(auto_switch) = patch.auto_switch {
            runtime.auto_switch = auto_switch;
        }
        if let Some(low_power) = patch.low_power {
            runtime.low_power = low_power;
        }
        if let Some(restore_on_exit) = patch.restore_on_exit {
            runtime.restore_on_exit = restore_on_exit;
        }
        Self::build_status(&runtime, profiles, monitor_count)
    }

    pub fn restore_original(
        &self,
        profiles: Vec<WallpaperProfile>,
        monitor_count: usize,
    ) -> AppResult<WallpaperStatus> {
        let mut runtime = self.lock_runtime();
        if runtime.active || runtime.current_applied_path.is_some() {
            if let Some(ref orig_path) = runtime.original_wallpaper_path {
                self.adapter.set_wallpaper(Path::new(orig_path))?;
            } else if runtime.original_captured {
                self.adapter.set_wallpaper(Path::new(""))?;
            }

            runtime.active = false;
            runtime.paused = false;
            runtime.original_captured = false;
            runtime.current_applied_path = None;
            runtime.active_profile_id = None;
            runtime.last_scene_key = None;
            runtime.pending_scene = None;
        }

        Ok(Self::build_status(&runtime, profiles, monitor_count))
    }

    /// Guaranteed cleanup hook called on `quit_app` / app shutdown.
    /// Restores the user's original desktop wallpaper cleanly whenever `active && restore_on_exit`.
    pub fn restore_original_on_exit(&self) {
        let mut runtime = self.lock_runtime();
        if !runtime.active || !runtime.restore_on_exit {
            return;
        }

        let restore_result = if let Some(ref orig_path) = runtime.original_wallpaper_path {
            self.adapter.set_wallpaper(Path::new(orig_path))
        } else if runtime.original_captured {
            self.adapter.set_wallpaper(Path::new(""))
        } else {
            return;
        };

        match restore_result {
            Ok(()) => {
                info!(
                    original = ?runtime.original_wallpaper_path,
                    "Restored user's original desktop wallpaper on exit"
                );
                runtime.active = false;
                runtime.paused = false;
                runtime.original_captured = false;
                runtime.current_applied_path = None;
                runtime.active_profile_id = None;
                runtime.last_scene_key = None;
                runtime.pending_scene = None;
            }
            Err(err) => {
                warn!(
                    original = ?runtime.original_wallpaper_path,
                    "Failed to restore original desktop wallpaper on exit: {}",
                    err
                );
            }
        }
    }
}

impl Drop for WallpaperManager {
    fn drop(&mut self) {
        self.restore_original_on_exit();
    }
}

fn normalize_scene(scene: &str) -> &'static str {
    match scene.trim().to_ascii_lowercase().as_str() {
        "clear" => "clear",
        "partly-cloudy" | "partly_cloudy" => "partly-cloudy",
        "cloudy" | "overcast" => "cloudy",
        "fog" | "mist" => "fog",
        "rain" | "drizzle" | "showers" => "rain",
        "snow" | "sleet" => "snow",
        "thunderstorm" | "storm" => "thunderstorm",
        _ => "clear",
    }
}

fn normalize_phase(phase: &str) -> &'static str {
    match phase.trim().to_ascii_lowercase().as_str() {
        "sunrise" | "dawn" => "sunrise",
        "day" | "daytime" => "day",
        "sunset" | "dusk" => "sunset",
        "night" | "nighttime" => "night",
        _ => "day",
    }
}

fn find_enabled_profile_for_key<'a>(
    profiles: &'a [WallpaperProfile],
    scene_key: &str,
) -> Option<&'a WallpaperProfile> {
    // Prefer user-created (non-builtin) profiles over builtin profiles for the same scene key.
    profiles
        .iter()
        .find(|p| p.enabled && !p.is_builtin && p.weather_scene.eq_ignore_ascii_case(scene_key))
        .or_else(|| {
            profiles
                .iter()
                .find(|p| p.enabled && p.weather_scene.eq_ignore_ascii_case(scene_key))
        })
}

fn select_profile<'a>(
    profiles: &'a [WallpaperProfile],
    requested_profile_id: Option<i64>,
    scene: &str,
    phase: &str,
) -> AppResult<Option<&'a WallpaperProfile>> {
    if let Some(req_id) = requested_profile_id {
        let found = profiles
            .iter()
            .find(|p| p.id == req_id)
            .ok_or_else(|| AppError::NotFound(format!("未找到壁纸配置方案 ID: {}", req_id)))?;
        return Ok(Some(found));
    }

    // Precipitation scenes take priority over generic solar-phase profiles.
    let is_precip = matches!(scene, "rain" | "thunderstorm" | "snow");
    if is_precip {
        if let Some(p) = find_enabled_profile_for_key(profiles, scene) {
            return Ok(Some(p));
        }
        if scene == "thunderstorm" {
            if let Some(p) = find_enabled_profile_for_key(profiles, "rain") {
                return Ok(Some(p));
            }
        }
        if matches!(phase, "sunrise" | "sunset" | "night") {
            if let Some(p) = find_enabled_profile_for_key(profiles, phase) {
                return Ok(Some(p));
            }
        }
    } else {
        if matches!(phase, "sunrise" | "sunset" | "night") {
            if let Some(p) = find_enabled_profile_for_key(profiles, phase) {
                return Ok(Some(p));
            }
        }
        if let Some(p) = find_enabled_profile_for_key(profiles, scene) {
            return Ok(Some(p));
        }
    }

    if let Some(p) = find_enabled_profile_for_key(profiles, "any") {
        return Ok(Some(p));
    }

    Ok(profiles.iter().find(|p| p.enabled))
}

// ============================================================================
// Procedural Apple Weather–Inspired Atmospheric Wallpaper Renderer
// ============================================================================

#[derive(Clone, Copy)]
struct Rgb {
    r: f32,
    g: f32,
    b: f32,
}

impl Rgb {
    const fn from_hex(hex: u32) -> Self {
        Self {
            r: ((hex >> 16) & 0xFF) as f32,
            g: ((hex >> 8) & 0xFF) as f32,
            b: (hex & 0xFF) as f32,
        }
    }

    #[inline]
    fn lerp(self, other: Self, t: f32) -> Self {
        let t = t.clamp(0.0, 1.0);
        Self {
            r: self.r + (other.r - self.r) * t,
            g: self.g + (other.g - self.g) * t,
            b: self.b + (other.b - self.b) * t,
        }
    }
}

struct SkyPalette {
    top: Rgb,
    mid: Rgb,
    horizon: Rgb,
    glow_color: Rgb,
    cloud_light: Rgb,
    cloud_shadow: Rgb,
}

fn palette_for(scene: &str, phase: &str) -> SkyPalette {
    match (scene, phase) {
        ("clear", "sunrise") => SkyPalette {
            top: Rgb::from_hex(0x1C2B57),
            mid: Rgb::from_hex(0xAE566D),
            horizon: Rgb::from_hex(0xF6AE6B),
            glow_color: Rgb::from_hex(0xFFE0A3),
            cloud_light: Rgb::from_hex(0xFFD6AD),
            cloud_shadow: Rgb::from_hex(0x704868),
        },
        ("clear", "sunset") => SkyPalette {
            top: Rgb::from_hex(0x1A2249),
            mid: Rgb::from_hex(0x8E3B61),
            horizon: Rgb::from_hex(0xF28949),
            glow_color: Rgb::from_hex(0xFFC478),
            cloud_light: Rgb::from_hex(0xFFB888),
            cloud_shadow: Rgb::from_hex(0x5A2F54),
        },
        ("clear", "night") => SkyPalette {
            top: Rgb::from_hex(0x060D21),
            mid: Rgb::from_hex(0x0F2046),
            horizon: Rgb::from_hex(0x1E3A6C),
            glow_color: Rgb::from_hex(0xD8E8FF),
            cloud_light: Rgb::from_hex(0x5A749E),
            cloud_shadow: Rgb::from_hex(0x162544),
        },
        ("clear", _) => SkyPalette {
            top: Rgb::from_hex(0x114E9E),
            mid: Rgb::from_hex(0x2B7DE2),
            horizon: Rgb::from_hex(0x7BBDF8),
            glow_color: Rgb::from_hex(0xFFF3C8),
            cloud_light: Rgb::from_hex(0xF5F9FF),
            cloud_shadow: Rgb::from_hex(0x9BC3E8),
        },

        ("partly-cloudy", "sunrise") => SkyPalette {
            top: Rgb::from_hex(0x253258),
            mid: Rgb::from_hex(0x8E5872),
            horizon: Rgb::from_hex(0xE8A778),
            glow_color: Rgb::from_hex(0xFFDBA6),
            cloud_light: Rgb::from_hex(0xFAD2B4),
            cloud_shadow: Rgb::from_hex(0x634B69),
        },
        ("partly-cloudy", "sunset") => SkyPalette {
            top: Rgb::from_hex(0x222848),
            mid: Rgb::from_hex(0x7C4563),
            horizon: Rgb::from_hex(0xDF8859),
            glow_color: Rgb::from_hex(0xFFBF7D),
            cloud_light: Rgb::from_hex(0xF5B58B),
            cloud_shadow: Rgb::from_hex(0x4F3554),
        },
        ("partly-cloudy", "night") => SkyPalette {
            top: Rgb::from_hex(0x0B152C),
            mid: Rgb::from_hex(0x182A4C),
            horizon: Rgb::from_hex(0x2B4269),
            glow_color: Rgb::from_hex(0xC8DCFA),
            cloud_light: Rgb::from_hex(0x52698E),
            cloud_shadow: Rgb::from_hex(0x192842),
        },
        ("partly-cloudy", _) => SkyPalette {
            top: Rgb::from_hex(0x1D4F8E),
            mid: Rgb::from_hex(0x3B77B8),
            horizon: Rgb::from_hex(0x8EBBE2),
            glow_color: Rgb::from_hex(0xFFF1C6),
            cloud_light: Rgb::from_hex(0xF0F6FC),
            cloud_shadow: Rgb::from_hex(0x89A9C9),
        },

        ("cloudy", "sunrise") => SkyPalette {
            top: Rgb::from_hex(0x333A52),
            mid: Rgb::from_hex(0x6B5A6E),
            horizon: Rgb::from_hex(0xBC8E7E),
            glow_color: Rgb::from_hex(0xF2C2A2),
            cloud_light: Rgb::from_hex(0xCBA9A2),
            cloud_shadow: Rgb::from_hex(0x4A4459),
        },
        ("cloudy", "sunset") => SkyPalette {
            top: Rgb::from_hex(0x2B2F47),
            mid: Rgb::from_hex(0x634A60),
            horizon: Rgb::from_hex(0xB27967),
            glow_color: Rgb::from_hex(0xE8A885),
            cloud_light: Rgb::from_hex(0xBA9088),
            cloud_shadow: Rgb::from_hex(0x3F374F),
        },
        ("cloudy", "night") => SkyPalette {
            top: Rgb::from_hex(0x141C2B),
            mid: Rgb::from_hex(0x232F44),
            horizon: Rgb::from_hex(0x374760),
            glow_color: Rgb::from_hex(0x8AA2C4),
            cloud_light: Rgb::from_hex(0x4A5B75),
            cloud_shadow: Rgb::from_hex(0x1E283A),
        },
        ("cloudy", _) => SkyPalette {
            top: Rgb::from_hex(0x354860),
            mid: Rgb::from_hex(0x526780),
            horizon: Rgb::from_hex(0x8699AE),
            glow_color: Rgb::from_hex(0xDAE5F0),
            cloud_light: Rgb::from_hex(0xC8D4E0),
            cloud_shadow: Rgb::from_hex(0x5B6E84),
        },

        ("fog", "sunrise") => SkyPalette {
            top: Rgb::from_hex(0x4B5266),
            mid: Rgb::from_hex(0x877E8B),
            horizon: Rgb::from_hex(0xC9AFA4),
            glow_color: Rgb::from_hex(0xF5D9C4),
            cloud_light: Rgb::from_hex(0xD8C8C4),
            cloud_shadow: Rgb::from_hex(0x746F7D),
        },
        ("fog", "sunset") => SkyPalette {
            top: Rgb::from_hex(0x40445A),
            mid: Rgb::from_hex(0x7B6876),
            horizon: Rgb::from_hex(0xBC9486),
            glow_color: Rgb::from_hex(0xEBC0A8),
            cloud_light: Rgb::from_hex(0xCBB1AC),
            cloud_shadow: Rgb::from_hex(0x635768),
        },
        ("fog", "night") => SkyPalette {
            top: Rgb::from_hex(0x1B2534),
            mid: Rgb::from_hex(0x2F3C50),
            horizon: Rgb::from_hex(0x4E5E73),
            glow_color: Rgb::from_hex(0x95A8BF),
            cloud_light: Rgb::from_hex(0x6B7C91),
            cloud_shadow: Rgb::from_hex(0x2D394A),
        },
        ("fog", _) => SkyPalette {
            top: Rgb::from_hex(0x5A6B7E),
            mid: Rgb::from_hex(0x7E8FA2),
            horizon: Rgb::from_hex(0xB3C1CE),
            glow_color: Rgb::from_hex(0xE8EFF5),
            cloud_light: Rgb::from_hex(0xD4DFE8),
            cloud_shadow: Rgb::from_hex(0x8495A6),
        },

        ("rain", "sunrise") => SkyPalette {
            top: Rgb::from_hex(0x202840),
            mid: Rgb::from_hex(0x444864),
            horizon: Rgb::from_hex(0x7B6A75),
            glow_color: Rgb::from_hex(0xC9A29C),
            cloud_light: Rgb::from_hex(0x6F6C82),
            cloud_shadow: Rgb::from_hex(0x2A3248),
        },
        ("rain", "sunset") => SkyPalette {
            top: Rgb::from_hex(0x1C2239),
            mid: Rgb::from_hex(0x413C57),
            horizon: Rgb::from_hex(0x745A68),
            glow_color: Rgb::from_hex(0xC2918B),
            cloud_light: Rgb::from_hex(0x675D75),
            cloud_shadow: Rgb::from_hex(0x262B42),
        },
        ("rain", "night") => SkyPalette {
            top: Rgb::from_hex(0x0A121F),
            mid: Rgb::from_hex(0x162336),
            horizon: Rgb::from_hex(0x273A54),
            glow_color: Rgb::from_hex(0x6C88AB),
            cloud_light: Rgb::from_hex(0x364A66),
            cloud_shadow: Rgb::from_hex(0x121D2E),
        },
        ("rain", _) => SkyPalette {
            top: Rgb::from_hex(0x1A2B42),
            mid: Rgb::from_hex(0x2C435F),
            horizon: Rgb::from_hex(0x4A637F),
            glow_color: Rgb::from_hex(0x9BB4CC),
            cloud_light: Rgb::from_hex(0x6B829B),
            cloud_shadow: Rgb::from_hex(0x24364C),
        },

        ("snow", "sunrise") => SkyPalette {
            top: Rgb::from_hex(0x344365),
            mid: Rgb::from_hex(0x737B9A),
            horizon: Rgb::from_hex(0xD2B2B5),
            glow_color: Rgb::from_hex(0xFCE0D2),
            cloud_light: Rgb::from_hex(0xE8D8DE),
            cloud_shadow: Rgb::from_hex(0x6E7896),
        },
        ("snow", "sunset") => SkyPalette {
            top: Rgb::from_hex(0x2C3859),
            mid: Rgb::from_hex(0x676687),
            horizon: Rgb::from_hex(0xC09EA0),
            glow_color: Rgb::from_hex(0xF2C9BE),
            cloud_light: Rgb::from_hex(0xDCC8CE),
            cloud_shadow: Rgb::from_hex(0x5E6280),
        },
        ("snow", "night") => SkyPalette {
            top: Rgb::from_hex(0x101D33),
            mid: Rgb::from_hex(0x233756),
            horizon: Rgb::from_hex(0x486285),
            glow_color: Rgb::from_hex(0xC5DAFA),
            cloud_light: Rgb::from_hex(0x7590B5),
            cloud_shadow: Rgb::from_hex(0x263957),
        },
        ("snow", _) => SkyPalette {
            top: Rgb::from_hex(0x3A5678),
            mid: Rgb::from_hex(0x6283A6),
            horizon: Rgb::from_hex(0xAEC6DC),
            glow_color: Rgb::from_hex(0xEEF6FF),
            cloud_light: Rgb::from_hex(0xE3EEF8),
            cloud_shadow: Rgb::from_hex(0x7C99B8),
        },

        ("thunderstorm", "sunrise") => SkyPalette {
            top: Rgb::from_hex(0x161A2E),
            mid: Rgb::from_hex(0x35324D),
            horizon: Rgb::from_hex(0x645062),
            glow_color: Rgb::from_hex(0xD8D2FF),
            cloud_light: Rgb::from_hex(0x595273),
            cloud_shadow: Rgb::from_hex(0x1B1F36),
        },
        ("thunderstorm", "sunset") => SkyPalette {
            top: Rgb::from_hex(0x14172B),
            mid: Rgb::from_hex(0x332C47),
            horizon: Rgb::from_hex(0x5E4659),
            glow_color: Rgb::from_hex(0xD6CEFF),
            cloud_light: Rgb::from_hex(0x54496B),
            cloud_shadow: Rgb::from_hex(0x191B30),
        },
        ("thunderstorm", "night") => SkyPalette {
            top: Rgb::from_hex(0x070B18),
            mid: Rgb::from_hex(0x151632),
            horizon: Rgb::from_hex(0x29264E),
            glow_color: Rgb::from_hex(0xC9C6FF),
            cloud_light: Rgb::from_hex(0x3D3A69),
            cloud_shadow: Rgb::from_hex(0x0E1024),
        },
        ("thunderstorm", _) => SkyPalette {
            top: Rgb::from_hex(0x131A2F),
            mid: Rgb::from_hex(0x252B49),
            horizon: Rgb::from_hex(0x3E4364),
            glow_color: Rgb::from_hex(0xD4D2FF),
            cloud_light: Rgb::from_hex(0x565A80),
            cloud_shadow: Rgb::from_hex(0x1B2038),
        },

        _ => SkyPalette {
            top: Rgb::from_hex(0x1558B0),
            mid: Rgb::from_hex(0x287BE0),
            horizon: Rgb::from_hex(0x6EB4F5),
            glow_color: Rgb::from_hex(0xFFF2C8),
            cloud_light: Rgb::from_hex(0xF0F6FC),
            cloud_shadow: Rgb::from_hex(0x8FB6DD),
        },
    }
}

struct DetRng(u64);

impl DetRng {
    fn new(seed: u64) -> Self {
        Self(seed.wrapping_add(0x9E37_79B9_7F4A_7C15))
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn next_f32(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32) / ((1u32 << 24) as f32)
    }

    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.next_f32()
    }
}

fn scene_seed(scene: &str, phase: &str) -> u64 {
    let mut h: u64 = 0xCBF2_9CE4_8422_2325;
    for b in scene.bytes().chain(std::iter::once(b'_')).chain(phase.bytes()) {
        h ^= b as u64;
        h = h.wrapping_mul(0x100_0000_01B3);
    }
    h
}

/// 14-bit fixed-point channel scale (`255 * 64 = 16320`) for banding-free atmospheric blending.
const CH14_SHIFT: u32 = 6;
const CH14_SCALE: f32 = 64.0;
const CH14_MAX: i32 = 255 * 64;

#[inline]
fn clamp_bounds(min_f: f32, max_f: f32, limit: usize) -> Option<(usize, usize)> {
    if limit == 0 || !min_f.is_finite() || !max_f.is_finite() {
        return None;
    }
    let lo = min_f.floor() as isize;
    let hi = max_f.ceil() as isize;
    if hi < 0 || lo >= limit as isize {
        return None;
    }
    let start = lo.max(0) as usize;
    let end = hi.min(limit as isize - 1) as usize;
    if start > end {
        None
    } else {
        Some((start, end))
    }
}

#[inline]
fn blend_pixel_rgb(buf: &mut [u8], idx: usize, cr: i32, cg: i32, cb: i32, a_q8: i32) {
    if a_q8 <= 0 {
        return;
    }
    let a = a_q8.min(256);
    let r0 = buf[idx] as i32;
    let g0 = buf[idx + 1] as i32;
    let b0 = buf[idx + 2] as i32;
    buf[idx] = (r0 + (((cr - r0) * a) >> 8)) as u8;
    buf[idx + 1] = (g0 + (((cg - g0) * a) >> 8)) as u8;
    buf[idx + 2] = (b0 + (((cb - b0) * a) >> 8)) as u8;
}

#[inline]
fn add_glow_pixel_rgb(buf: &mut [u8], idx: usize, color: Rgb, strength: f32) {
    let s = strength.clamp(0.0, 1.0);
    if s <= 0.002 {
        return;
    }
    // Screen-like additive blend avoids harsh clipping while preserving luminous color.
    let sr = (color.r * (256.0 / 255.0) * s) as i32;
    let sg = (color.g * (256.0 / 255.0) * s) as i32;
    let sb = (color.b * (256.0 / 255.0) * s) as i32;
    let r0 = buf[idx] as i32;
    let g0 = buf[idx + 1] as i32;
    let b0 = buf[idx + 2] as i32;
    buf[idx] = (r0 + (((255 - r0) * sr) >> 8)) as u8;
    buf[idx + 1] = (g0 + (((255 - g0) * sg) >> 8)) as u8;
    buf[idx + 2] = (b0 + (((255 - b0) * sb) >> 8)) as u8;
}

#[allow(clippy::too_many_arguments)]
fn draw_radial_glow(
    buf: &mut [u16],
    w: usize,
    h: usize,
    cx: f32,
    cy: f32,
    rx: f32,
    ry: f32,
    color: Rgb,
    intensity: f32,
) {
    let intensity = intensity.clamp(0.0, 1.0);
    if intensity <= 0.001 {
        return;
    }
    let Some((y0, y1)) = clamp_bounds(cy - ry, cy + ry, h) else {
        return;
    };
    let inv_rx = 1.0 / rx.max(1.0);
    let inv_ry = 1.0 / ry.max(1.0);
    let cr_k = color.r * (256.0 / 255.0) * intensity;
    let cg_k = color.g * (256.0 / 255.0) * intensity;
    let cb_k = color.b * (256.0 / 255.0) * intensity;

    for y in y0..=y1 {
        let dy = (y as f32 - cy) * inv_ry;
        let dy2 = dy * dy;
        if dy2 >= 1.0 {
            continue;
        }
        let max_dx = (1.0 - dy2).sqrt() * rx;
        let Some((x0, x1)) = clamp_bounds(cx - max_dx, cx + max_dx, w) else {
            continue;
        };
        let row_start = (y * w + x0) * 3;
        let row_end = (y * w + x1 + 1) * 3;
        let mut dx = (x0 as f32 - cx) * inv_rx;

        for px in buf[row_start..row_end].as_chunks_mut::<3>().0 {
            let d2 = dx * dx + dy2;
            dx += inv_rx;
            if d2 >= 1.0 {
                continue;
            }
            // Fast algebraic quartic falloff matches smooth Gaussian-like radial glow without exp().
            let m = 1.0 - d2;
            let m2 = m * m;
            let falloff = m2 * m2;
            let sr = (cr_k * falloff) as i32;
            let sg = (cg_k * falloff) as i32;
            let sb = (cb_k * falloff) as i32;
            if (sr | sg | sb) == 0 {
                continue;
            }
            let r0 = px[0] as i32;
            let g0 = px[1] as i32;
            let b0 = px[2] as i32;
            px[0] = (r0 + (((CH14_MAX - r0) * sr) >> 8)) as u16;
            px[1] = (g0 + (((CH14_MAX - g0) * sg) >> 8)) as u16;
            px[2] = (b0 + (((CH14_MAX - b0) * sb) >> 8)) as u16;
        }
    }
}

fn draw_sharp_celestial_core(
    buf: &mut [u8],
    w: usize,
    h: usize,
    cx: f32,
    cy: f32,
    core_r: f32,
    color: Rgb,
) {
    let outer_r = core_r * 1.35;
    let Some((y0, y1)) = clamp_bounds(cy - outer_r, cy + outer_r, h) else {
        return;
    };
    let outer_r2 = outer_r * outer_r;
    let inv_feather = 1.0 / (core_r * 0.45).max(1.0);

    for y in y0..=y1 {
        let dy = y as f32 - cy;
        let dy2 = dy * dy;
        if dy2 >= outer_r2 {
            continue;
        }
        let max_dx = (outer_r2 - dy2).sqrt();
        let Some((x0, x1)) = clamp_bounds(cx - max_dx, cx + max_dx, w) else {
            continue;
        };
        let row = y * w;
        for x in x0..=x1 {
            let dx = x as f32 - cx;
            let dist = (dx * dx + dy2).sqrt();
            if dist >= outer_r {
                continue;
            }
            let core = ((outer_r - dist) * inv_feather).clamp(0.0, 1.0);
            let idx = (row + x) * 3;
            add_glow_pixel_rgb(buf, idx, color, core * 0.92);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_cloud_puff(
    buf: &mut [u16],
    w: usize,
    h: usize,
    cx: f32,
    cy: f32,
    rx: f32,
    ry: f32,
    top_color: Rgb,
    bottom_color: Rgb,
    opacity: f32,
) {
    let opacity = opacity.clamp(0.0, 1.0);
    if opacity <= 0.001 {
        return;
    }
    let Some((y0, y1)) = clamp_bounds(cy - ry, cy + ry, h) else {
        return;
    };
    let inv_rx = 1.0 / rx.max(1.0);
    let inv_ry = 1.0 / ry.max(1.0);
    let op_q8 = opacity * 256.0;

    for y in y0..=y1 {
        let dy = (y as f32 - cy) * inv_ry;
        let dy2 = dy * dy;
        if dy2 >= 1.0 {
            continue;
        }
        let max_dx = (1.0 - dy2).sqrt() * rx;
        let Some((x0, x1)) = clamp_bounds(cx - max_dx, cx + max_dx, w) else {
            continue;
        };
        // Top of puff catches sunlight/moonlight; underside blends softly into shadow tone.
        let shade_t = ((dy + 1.0) * 0.5).clamp(0.0, 1.0);
        let c = top_color.lerp(bottom_color, shade_t * 0.85);
        let cr = (c.r * CH14_SCALE) as i32;
        let cg = (c.g * CH14_SCALE) as i32;
        let cb = (c.b * CH14_SCALE) as i32;

        let row_start = (y * w + x0) * 3;
        let row_end = (y * w + x1 + 1) * 3;
        let mut dx = (x0 as f32 - cx) * inv_rx;

        for px in buf[row_start..row_end].as_chunks_mut::<3>().0 {
            let d2 = dx * dx + dy2;
            dx += inv_rx;
            if d2 >= 1.0 {
                continue;
            }
            let m = 1.0 - d2;
            let a_q8 = (m * m * op_q8) as i32;
            if a_q8 <= 0 {
                continue;
            }
            let r0 = px[0] as i32;
            let g0 = px[1] as i32;
            let b0 = px[2] as i32;
            px[0] = (r0 + (((cr - r0) * a_q8) >> 8)) as u16;
            px[1] = (g0 + (((cg - g0) * a_q8) >> 8)) as u16;
            px[2] = (b0 + (((cb - b0) * a_q8) >> 8)) as u16;
        }
    }
}

fn draw_stars(buf: &mut [u8], w: usize, h: usize, count: usize, rng: &mut DetRng) {
    let wf = w as f32;
    let hf = h as f32;

    for _ in 0..count {
        let x = rng.range(0.01, 0.99) * wf;
        let y_bias = rng.next_f32().powf(1.35);
        let y = y_bias * hf * 0.66;
        let brightness = rng.range(0.28, 0.95) * (1.0 - y / (hf * 0.72)).clamp(0.15, 1.0);
        let radius = if rng.next_f32() > 0.86 { 2.2 } else { 1.25 };
        let inv_r = 1.0 / radius;

        let tint_roll = rng.next_f32();
        let color = if tint_roll < 0.25 {
            Rgb::from_hex(0xD5E6FF)
        } else if tint_roll > 0.82 {
            Rgb::from_hex(0xFFF0D4)
        } else {
            Rgb::from_hex(0xF5F8FF)
        };

        let Some((x0, x1)) = clamp_bounds(x - radius, x + radius, w) else {
            continue;
        };
        let Some((y0, y1)) = clamp_bounds(y - radius, y + radius, h) else {
            continue;
        };

        for py in y0..=y1 {
            let dy = py as f32 - y;
            let dy2 = dy * dy;
            let row = py * w;
            for px in x0..=x1 {
                let dx = px as f32 - x;
                let dist = (dx * dx + dy2).sqrt();
                if dist >= radius {
                    continue;
                }
                let t = 1.0 - dist * inv_r;
                let a = t * t * brightness;
                let idx = (row + px) * 3;
                add_glow_pixel_rgb(buf, idx, color, a);
            }
        }
    }
}

fn draw_mist_bands(
    buf: &mut [u16],
    w: usize,
    h: usize,
    mist_color: Rgb,
    band_count: usize,
    max_opacity: f32,
    rng: &mut DetRng,
) {
    let wf = w as f32;
    let hf = h as f32;
    let cr = (mist_color.r * CH14_SCALE) as i32;
    let cg = (mist_color.g * CH14_SCALE) as i32;
    let cb = (mist_color.b * CH14_SCALE) as i32;
    let mut wave_y = vec![0.0_f32; w];
    let mut horiz_op_q8 = vec![0.0_f32; w];

    for b in 0..band_count {
        let base_y = hf * (0.28 + (b as f32 / band_count.max(1) as f32) * 0.62);
        let thickness = hf * rng.range(0.055, 0.135);
        let inv_t = 1.0 / thickness.max(1.0);
        let freq = rng.range(1.2, 2.8) * std::f32::consts::TAU / wf;
        let phase = rng.range(0.0, std::f32::consts::TAU);
        let amp = hf * rng.range(0.012, 0.032);
        let opacity = (max_opacity * rng.range(0.55, 1.0)).clamp(0.0, 1.0);

        let Some((y0, y1)) = clamp_bounds(base_y - thickness - amp, base_y + thickness + amp, h)
        else {
            continue;
        };

        for x in 0..w {
            let xf = x as f32;
            wave_y[x] = base_y + (xf * freq + phase).sin() * amp;
            let horiz_mod = 0.72 + 0.28 * (xf * freq * 0.5 + phase * 1.7).cos();
            horiz_op_q8[x] = opacity * horiz_mod * 256.0;
        }

        // Row-major scan keeps memory writes cache-friendly.
        for y in y0..=y1 {
            let yf = y as f32;
            let row_slice = &mut buf[y * w * 3..(y + 1) * w * 3];
            for (x, px) in row_slice.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                let d = (yf - wave_y[x]) * inv_t;
                let d2 = d * d;
                if d2 >= 1.0 {
                    continue;
                }
                let m = 1.0 - d2;
                let a_q8 = (m * m * horiz_op_q8[x]) as i32;
                if a_q8 <= 0 {
                    continue;
                }
                let r0 = px[0] as i32;
                let g0 = px[1] as i32;
                let b0 = px[2] as i32;
                px[0] = (r0 + (((cr - r0) * a_q8) >> 8)) as u16;
                px[1] = (g0 + (((cg - g0) * a_q8) >> 8)) as u16;
                px[2] = (b0 + (((cb - b0) * a_q8) >> 8)) as u16;
            }
        }
    }
}

fn draw_rain_streaks(
    buf: &mut [u8],
    w: usize,
    h: usize,
    streak_count: usize,
    angle_dx: f32,
    color: Rgb,
    rng: &mut DetRng,
) {
    let wf = w as f32;
    let hf = h as f32;
    let scale = hf / 1080.0;
    let cr = color.r as i32;
    let cg = color.g as i32;
    let cb = color.b as i32;

    for _ in 0..streak_count {
        let depth = rng.next_f32(); // 0 = far, 1 = near
        let x_start = rng.range(-0.08, 1.08) * wf;
        let y_start = rng.range(-0.05, 1.02) * hf;
        let length = (26.0 + depth * 64.0) * scale;
        let alpha_q8 = (0.08 + depth * 0.26) * 256.0;
        let half_width = if depth > 0.72 { 1.15 * scale } else { 0.75 * scale };
        let inv_cov = 1.0 / (half_width + 0.35);

        let steps = (length.ceil() as usize).max(8);
        let inv_steps = 1.0 / steps as f32;
        for s in 0..=steps {
            let t = s as f32 * inv_steps;
            // Smooth algebraic parabolic taper avoids transcendental sin/powf per step.
            let taper = 4.0 * t * (1.0 - t);
            let px = x_start + angle_dx * length * t;
            let py = y_start + length * t;

            let iy = py.round() as isize;
            if iy < 0 || iy >= h as isize {
                continue;
            }
            let Some((ix0, ix1)) = clamp_bounds(px - half_width, px + half_width, w) else {
                continue;
            };
            let row = (iy as usize) * w;
            let base_a = alpha_q8 * taper;
            for ix in ix0..=ix1 {
                let dist = (ix as f32 - px).abs();
                let cov = (1.0 - dist * inv_cov).clamp(0.0, 1.0);
                let a_q8 = (base_a * cov) as i32;
                if a_q8 > 0 {
                    let idx = (row + ix) * 3;
                    blend_pixel_rgb(buf, idx, cr, cg, cb, a_q8);
                }
            }
        }
    }
}

fn draw_snowflakes(
    buf: &mut [u8],
    w: usize,
    h: usize,
    flake_count: usize,
    color: Rgb,
    rng: &mut DetRng,
) {
    let wf = w as f32;
    let hf = h as f32;
    let scale = hf / 1080.0;
    let cr = color.r as i32;
    let cg = color.g as i32;
    let cb = color.b as i32;

    for _ in 0..flake_count {
        let depth = rng.next_f32();
        let cx = rng.range(0.0, 1.0) * wf;
        let cy = rng.range(0.0, 1.0) * hf;
        let radius = (1.3 + depth * depth * 5.8) * scale;
        let opacity_q8 = if depth > 0.85 {
            // Soft large foreground bokeh flake
            rng.range(0.16, 0.34) * 256.0
        } else {
            rng.range(0.28, 0.78) * 256.0
        };
        let inv_r2 = 1.0 / (radius * radius).max(0.25);

        let Some((x0, x1)) = clamp_bounds(cx - radius, cx + radius, w) else {
            continue;
        };
        let Some((y0, y1)) = clamp_bounds(cy - radius, cy + radius, h) else {
            continue;
        };

        for py in y0..=y1 {
            let dy = py as f32 - cy;
            let dy2 = dy * dy;
            let row = py * w;
            for px in x0..=x1 {
                let dx = px as f32 - cx;
                let u = (dx * dx + dy2) * inv_r2;
                if u >= 1.0 {
                    continue;
                }
                let m = 1.0 - u;
                let a_q8 = (m * m * opacity_q8) as i32;
                if a_q8 > 0 {
                    let idx = (row + px) * 3;
                    blend_pixel_rgb(buf, idx, cr, cg, cb, a_q8);
                }
            }
        }
    }
}

/// Bilinearly upscales a half-resolution 14-bit RGB atmospheric buffer to full-resolution 8-bit RGB
/// with 4-row ordered vertical anti-banding dithering. Keeping each scanline horizontally coherent
/// eliminates 8-bit sky-gradient banding while allowing PNG `FilterType::Sub` + `CompressionType::Fast`
/// to achieve ~3× smaller files and ~1.6× faster encoding.
fn upscale_2x_bilinear_dithered(src: &[u16], bw: usize, bh: usize) -> Vec<u8> {
    let w = bw * 2;
    let h = bh * 2;
    let mut dst = vec![0u8; w * h * 3];
    let src_stride = bw * 3;
    let dst_stride = w * 3;

    for sy in 0..bh {
        let sy1 = if sy + 1 < bh { sy + 1 } else { bh - 1 };
        let srow0 = &src[sy * src_stride..(sy + 1) * src_stride];
        let srow1 = &src[sy1 * src_stride..(sy1 + 1) * src_stride];

        let dst_pair = &mut dst[(sy * 2) * dst_stride..(sy * 2 + 2) * dst_stride];
        let (drow0, drow1) = dst_pair.split_at_mut(dst_stride);

        // 4-row ordered vertical offsets {8, 40, 24, 56} (average 32 = 0.5 LSB).
        // Max value 16320 + 56 = 16376; 16376 >> 6 = 255 (never overflows u8).
        let (o0, o1): (u32, u32) = if (sy & 1) == 0 { (8, 40) } else { (24, 56) };

        for sx in 0..bw {
            let s0 = sx * 3;
            let s1 = if sx + 1 < bw { s0 + 3 } else { s0 };
            let d0 = sx * 6;

            // Channel R
            let r00 = srow0[s0] as u32;
            let r10 = srow0[s1] as u32;
            let r01 = srow1[s0] as u32;
            let r11 = srow1[s1] as u32;
            drow0[d0] = ((r00 + o0) >> CH14_SHIFT) as u8;
            drow0[d0 + 3] = ((((r00 + r10) >> 1) + o0) >> CH14_SHIFT) as u8;
            drow1[d0] = ((((r00 + r01) >> 1) + o1) >> CH14_SHIFT) as u8;
            drow1[d0 + 3] = ((((r00 + r10 + r01 + r11 + 2) >> 2) + o1) >> CH14_SHIFT) as u8;

            // Channel G
            let g00 = srow0[s0 + 1] as u32;
            let g10 = srow0[s1 + 1] as u32;
            let g01 = srow1[s0 + 1] as u32;
            let g11 = srow1[s1 + 1] as u32;
            drow0[d0 + 1] = ((g00 + o0) >> CH14_SHIFT) as u8;
            drow0[d0 + 4] = ((((g00 + g10) >> 1) + o0) >> CH14_SHIFT) as u8;
            drow1[d0 + 1] = ((((g00 + g01) >> 1) + o1) >> CH14_SHIFT) as u8;
            drow1[d0 + 4] = ((((g00 + g10 + g01 + g11 + 2) >> 2) + o1) >> CH14_SHIFT) as u8;

            // Channel B
            let b00 = srow0[s0 + 2] as u32;
            let b10 = srow0[s1 + 2] as u32;
            let b01 = srow1[s0 + 2] as u32;
            let b11 = srow1[s1 + 2] as u32;
            drow0[d0 + 2] = ((b00 + o0) >> CH14_SHIFT) as u8;
            drow0[d0 + 5] = ((((b00 + b10) >> 1) + o0) >> CH14_SHIFT) as u8;
            drow1[d0 + 2] = ((((b00 + b01) >> 1) + o1) >> CH14_SHIFT) as u8;
            drow1[d0 + 5] = ((((b00 + b10 + b01 + b11 + 2) >> 2) + o1) >> CH14_SHIFT) as u8;
        }
    }

    dst
}

/// Renders an Apple Weather–inspired smooth atmospheric wallpaper PNG atomically (`write temp + rename`).
///
/// - Resolution: `1280×720` when `low_power` is `true`, `1920×1080` otherwise.
/// - Renders smooth low-frequency atmospheric layers (3-stop sky gradient, celestial halo glow,
///   volumetric clouds, mist bands) in 14-bit precision at half resolution and bilinearly upscales
///   with ordered dithering to eliminate banding, then overlays crisp native-resolution foreground
///   details (stars, sun/moon core disc, angled rain streaks, bokeh snowflakes).
pub fn render_atmospheric_wallpaper_png(
    path: &Path,
    scene: &str,
    phase: &str,
    low_power: bool,
) -> AppResult<()> {
    let norm_scene = normalize_scene(scene);
    let norm_phase = normalize_phase(phase);
    let (width, height): (u32, u32) = if low_power { (1280, 720) } else { (1920, 1080) };
    let w = width as usize;
    let h = height as usize;
    let wf = w as f32;
    let hf = h as f32;

    // Half-resolution 14-bit RGB canvas for low-frequency smooth atmospheric layers.
    let bw = w / 2;
    let bh = h / 2;
    let bwf = bw as f32;
    let bhf = bh as f32;

    let palette = palette_for(norm_scene, norm_phase);
    let mut rng = DetRng::new(scene_seed(norm_scene, norm_phase));
    let mut base_pixels = vec![0u16; bw * bh * 3];

    // 1. Base 3-stop smooth sky gradient + gentle edge vignette in 14-bit precision.
    let inv_bh = 1.0 / (bhf - 1.0).max(1.0);
    let inv_bw = 1.0 / (bwf - 1.0).max(1.0);
    let mut x_vig = vec![0.0_f32; bw];
    for (x, slot) in x_vig.iter_mut().enumerate() {
        let vx = (x as f32 * inv_bw - 0.5) * 2.0;
        *slot = vx * vx * 0.055;
    }

    for y in 0..bh {
        let ty = y as f32 * inv_bh;
        let base_row = if ty < 0.52 {
            palette.top.lerp(palette.mid, ty / 0.52)
        } else {
            palette.mid.lerp(palette.horizon, (ty - 0.52) / 0.48)
        };
        let vy = (ty - 0.5) * 2.0;
        let base_vig = 1.0 - vy * vy * 0.065;
        let r_scale = base_row.r * CH14_SCALE;
        let g_scale = base_row.g * CH14_SCALE;
        let b_scale = base_row.b * CH14_SCALE;

        let row_slice = &mut base_pixels[y * bw * 3..(y + 1) * bw * 3];
        for (px, &xv) in row_slice.as_chunks_mut::<3>().0.iter_mut().zip(x_vig.iter()) {
            let vig = base_vig - xv;
            px[0] = (r_scale * vig) as u16;
            px[1] = (g_scale * vig) as u16;
            px[2] = (b_scale * vig) as u16;
        }
    }

    // 2. Celestial radial glow halo (soft aura at half-res) and optional crisp core disc (drawn at full-res).
    let mut sharp_core: Option<(f32, f32, f32)> = None;
    match (norm_scene, norm_phase) {
        ("thunderstorm", _) => {
            draw_radial_glow(
                &mut base_pixels,
                bw,
                bh,
                bwf * 0.34,
                bhf * 0.27,
                bwf * 0.32,
                bhf * 0.28,
                palette.glow_color,
                0.30,
            );
            draw_radial_glow(
                &mut base_pixels,
                bw,
                bh,
                bwf * 0.72,
                bhf * 0.23,
                bwf * 0.25,
                bhf * 0.22,
                palette.glow_color,
                0.22,
            );
        }
        (_, "sunrise") => {
            let intensity = if matches!(norm_scene, "clear" | "partly-cloudy") {
                0.78
            } else {
                0.42
            };
            draw_radial_glow(
                &mut base_pixels,
                bw,
                bh,
                bwf * 0.70,
                bhf * 0.74,
                bwf * 0.56,
                bhf * 0.48,
                palette.glow_color,
                intensity,
            );
            if norm_scene == "clear" {
                sharp_core = Some((wf * 0.70, hf * 0.74, hf * 0.036));
            }
        }
        (_, "sunset") => {
            let intensity = if matches!(norm_scene, "clear" | "partly-cloudy") {
                0.80
            } else {
                0.44
            };
            draw_radial_glow(
                &mut base_pixels,
                bw,
                bh,
                bwf * 0.30,
                bhf * 0.75,
                bwf * 0.58,
                bhf * 0.48,
                palette.glow_color,
                intensity,
            );
            if norm_scene == "clear" {
                sharp_core = Some((wf * 0.30, hf * 0.75, hf * 0.038));
            }
        }
        ("clear" | "partly-cloudy" | "snow", "night") => {
            let moon_r = if norm_scene == "clear" {
                hf * 0.025
            } else {
                hf * 0.020
            };
            draw_radial_glow(
                &mut base_pixels,
                bw,
                bh,
                bwf * 0.78,
                bhf * 0.21,
                bwf * 0.26,
                bhf * 0.34,
                palette.glow_color,
                if norm_scene == "clear" { 0.52 } else { 0.32 },
            );
            sharp_core = Some((wf * 0.78, hf * 0.21, moon_r));
        }
        ("clear" | "partly-cloudy", "day") => {
            draw_radial_glow(
                &mut base_pixels,
                bw,
                bh,
                bwf * 0.77,
                bhf * 0.20,
                bwf * 0.44,
                bhf * 0.52,
                palette.glow_color,
                if norm_scene == "clear" { 0.68 } else { 0.48 },
            );
            if norm_scene == "clear" {
                sharp_core = Some((wf * 0.77, hf * 0.20, hf * 0.034));
            }
        }
        _ => {
            // Soft diffused upper sky glow for overcast / fog / rain daytime.
            draw_radial_glow(
                &mut base_pixels,
                bw,
                bh,
                bwf * 0.55,
                bhf * 0.18,
                bwf * 0.55,
                bhf * 0.38,
                palette.glow_color,
                0.20,
            );
        }
    }

    // 3. Layered soft volumetric clouds at half-res.
    let (cloud_clusters, cloud_opacity, y_min, y_max) = match norm_scene {
        "clear" => (3usize, 0.10_f32, 0.58_f32, 0.85_f32),
        "partly-cloudy" => (6usize, 0.34_f32, 0.22_f32, 0.76_f32),
        "cloudy" => (9usize, 0.44_f32, 0.14_f32, 0.72_f32),
        "fog" => (5usize, 0.26_f32, 0.16_f32, 0.60_f32),
        "rain" => (10usize, 0.48_f32, 0.06_f32, 0.54_f32),
        "snow" => (8usize, 0.36_f32, 0.10_f32, 0.62_f32),
        "thunderstorm" => (11usize, 0.56_f32, 0.05_f32, 0.52_f32),
        _ => (4usize, 0.22_f32, 0.25_f32, 0.75_f32),
    };

    for c in 0..cloud_clusters {
        let base_cx = bwf * ((c as f32 + 0.5) / cloud_clusters as f32 + rng.range(-0.08, 0.08));
        let base_cy = bhf * rng.range(y_min, y_max);
        let main_rx = bwf * rng.range(0.14, 0.26);
        let main_ry = bhf * rng.range(0.06, 0.14);

        // Each cluster is composed of 3 overlapping soft puffs for organic cloud silhouettes.
        draw_cloud_puff(
            &mut base_pixels,
            bw,
            bh,
            base_cx,
            base_cy,
            main_rx,
            main_ry,
            palette.cloud_light,
            palette.cloud_shadow,
            cloud_opacity,
        );
        draw_cloud_puff(
            &mut base_pixels,
            bw,
            bh,
            base_cx - main_rx * 0.48,
            base_cy + main_ry * 0.14,
            main_rx * 0.72,
            main_ry * 0.78,
            palette.cloud_light,
            palette.cloud_shadow,
            cloud_opacity * 0.85,
        );
        draw_cloud_puff(
            &mut base_pixels,
            bw,
            bh,
            base_cx + main_rx * 0.46,
            base_cy + main_ry * 0.10,
            main_rx * 0.76,
            main_ry * 0.80,
            palette.cloud_light,
            palette.cloud_shadow,
            cloud_opacity * 0.85,
        );
    }

    // 4. Soft atmospheric mist bands at half-res.
    match norm_scene {
        "fog" => {
            draw_mist_bands(&mut base_pixels, bw, bh, palette.cloud_light, 6, 0.34, &mut rng);
        }
        "rain" => {
            draw_mist_bands(&mut base_pixels, bw, bh, palette.horizon, 2, 0.12, &mut rng);
        }
        "thunderstorm" => {
            draw_mist_bands(&mut base_pixels, bw, bh, palette.horizon, 2, 0.14, &mut rng);
        }
        "snow" => {
            draw_mist_bands(&mut base_pixels, bw, bh, palette.cloud_light, 2, 0.14, &mut rng);
        }
        _ => {}
    }

    // 5. Bilinearly upscale atmospheric canvas to crisp native resolution with ordered dithering.
    let mut pixels = upscale_2x_bilinear_dithered(&base_pixels, bw, bh);

    // 6. Native-resolution crisp foreground details: night stars, celestial core disc, rain, snow.
    if norm_phase == "night" && matches!(norm_scene, "clear" | "partly-cloudy" | "snow") {
        let star_count = match norm_scene {
            "clear" => 210,
            "partly-cloudy" => 115,
            _ => 65,
        };
        draw_stars(&mut pixels, w, h, star_count, &mut rng);
    }

    if let Some((cx, cy, core_r)) = sharp_core {
        draw_sharp_celestial_core(&mut pixels, w, h, cx, cy, core_r, palette.glow_color);
    }

    match norm_scene {
        "rain" => {
            let streak_color = Rgb::from_hex(0xD8E8FA);
            let count = if low_power { 220 } else { 340 };
            draw_rain_streaks(&mut pixels, w, h, count, -0.22, streak_color, &mut rng);
        }
        "thunderstorm" => {
            let streak_color = Rgb::from_hex(0xE0E6FF);
            let count = if low_power { 280 } else { 440 };
            draw_rain_streaks(&mut pixels, w, h, count, -0.30, streak_color, &mut rng);
        }
        "snow" => {
            let flake_color = Rgb::from_hex(0xF6FAFF);
            let count = if low_power { 170 } else { 280 };
            draw_snowflakes(&mut pixels, w, h, count, flake_color, &mut rng);
        }
        _ => {}
    }

    // 7. Save atomically: encode RGB8 PNG with Fast compression to unique temp file, flush, then rename.
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;

    let stem = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("wallpaper.png");
    let tmp_path = parent.join(format!(".{}.{}.tmp", stem, Uuid::new_v4()));

    let encode_result: AppResult<()> = (|| {
        let file = File::create(&tmp_path)?;
        let mut writer = BufWriter::with_capacity(256 * 1024, file);
        let encoder =
            PngEncoder::new_with_quality(&mut writer, CompressionType::Fast, FilterType::Sub);
        encoder
            .write_image(&pixels, width, height, ColorType::Rgb8.into())
            .map_err(|err| {
                AppError::Io(std::io::Error::other(format!("编码 PNG 壁纸失败: {}", err)))
            })?;
        writer.flush()?;
        Ok(())
    })();

    if let Err(err) = encode_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::Io(err));
    }

    Ok(())
}

// ============================================================================
// Unit Tests (strictly using MockWallpaperAdapter — never mutates host desktop)
// ============================================================================

#[cfg(test)]
pub struct MockWallpaperAdapter {
    current: Mutex<Option<String>>,
    history: Mutex<Vec<String>>,
}

#[cfg(test)]
impl MockWallpaperAdapter {
    pub fn new(initial_wallpaper: Option<String>) -> Self {
        Self {
            current: Mutex::new(initial_wallpaper),
            history: Mutex::new(Vec::new()),
        }
    }

    pub fn current_wallpaper(&self) -> Option<String> {
        self.current.lock().unwrap().clone()
    }

    pub fn set_history(&self) -> Vec<String> {
        self.history.lock().unwrap().clone()
    }
}

#[cfg(test)]
impl WallpaperSystemAdapter for MockWallpaperAdapter {
    fn get_current_wallpaper(&self) -> AppResult<Option<String>> {
        Ok(self.current.lock().unwrap().clone())
    }

    fn set_wallpaper(&self, path: &Path) -> AppResult<()> {
        let value = path.to_string_lossy().to_string();
        let mut cur = self.current.lock().unwrap();
        if value.is_empty() {
            *cur = None;
        } else {
            *cur = Some(value.clone());
        }
        self.history.lock().unwrap().push(value);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn make_procedural_profile(id: i64, name: &str, weather_scene: &str) -> WallpaperProfile {
        WallpaperProfile {
            id,
            name: name.to_string(),
            mode: "procedural_weather".to_string(),
            weather_scene: weather_scene.to_string(),
            image_path: None,
            fit_mode: "fill".to_string(),
            enabled: true,
            is_builtin: true,
            data_source: "wallpaper_manager".to_string(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    fn make_custom_profile(
        id: i64,
        name: &str,
        weather_scene: &str,
        image_path: PathBuf,
    ) -> WallpaperProfile {
        WallpaperProfile {
            id,
            name: name.to_string(),
            mode: "custom_image".to_string(),
            weather_scene: weather_scene.to_string(),
            image_path: Some(image_path.to_string_lossy().to_string()),
            fit_mode: "fill".to_string(),
            enabled: true,
            is_builtin: false,
            data_source: "wallpaper_manager".to_string(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn test_render_atmospheric_wallpaper_png_resolutions_and_scenes() {
        let dir = TempDir::new().unwrap();

        // Low power 1280x720
        let low_path = dir.path().join("weather_live_rain_night.png");
        render_atmospheric_wallpaper_png(&low_path, "rain", "night", true).unwrap();
        assert!(low_path.exists());
        let low_img = image::open(&low_path).unwrap();
        assert_eq!(low_img.width(), 1280);
        assert_eq!(low_img.height(), 720);

        // Normal 1920x1080
        let hd_path = dir.path().join("weather_live_clear_sunrise.png");
        render_atmospheric_wallpaper_png(&hd_path, "clear", "sunrise", false).unwrap();
        assert!(hd_path.exists());
        let hd_img = image::open(&hd_path).unwrap();
        assert_eq!(hd_img.width(), 1920);
        assert_eq!(hd_img.height(), 1080);

        // Verify distinct scenes produce valid PNGs without leftover temp files
        for (scene, phase) in [
            ("snow", "day"),
            ("fog", "sunset"),
            ("thunderstorm", "night"),
            ("partly-cloudy", "day"),
        ] {
            let p = dir.path().join(format!("weather_live_{}_{}.png", scene, phase));
            render_atmospheric_wallpaper_png(&p, scene, phase, true).unwrap();
            let decoded = image::open(&p).unwrap();
            assert_eq!((decoded.width(), decoded.height()), (1280, 720));
        }

        let tmp_leftovers: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(tmp_leftovers.is_empty());
    }

    #[test]
    fn test_original_wallpaper_capture_never_overwritten_and_restored_on_exit() {
        let dir = TempDir::new().unwrap();
        let original = r"C:\Users\Tester\Pictures\my_original_wallpaper.jpg".to_string();
        let adapter = Arc::new(MockWallpaperAdapter::new(Some(original.clone())));
        let mgr = WallpaperManager::with_adapter(dir.path().join("wallpapers"), adapter.clone());

        let profiles = vec![make_procedural_profile(1, "自动天气氛围壁纸", "any")];

        // Use low_power for faster test execution
        let cfg = mgr.update_config(
            &WallpaperConfigPatch {
                auto_switch: Some(true),
                low_power: Some(true),
                restore_on_exit: Some(true),
            },
            profiles.clone(),
            2,
        );
        assert_eq!(cfg.render_strategy, RENDER_STRATEGY_LABEL);
        assert_eq!(cfg.monitor_count, 2);
        assert!(cfg.low_power);

        // First activation captures original wallpaper
        let st1 = mgr
            .apply_for_scene("clear", "day", &profiles, None, 2)
            .unwrap();
        assert!(st1.active);
        assert!(!st1.paused);
        assert_eq!(st1.original_wallpaper_path.as_deref(), Some(original.as_str()));
        assert_eq!(st1.last_scene_key.as_deref(), Some("clear_day"));
        let applied1 = st1.current_applied_path.clone().unwrap();
        assert!(applied1.ends_with("weather_live_clear_day.png"));
        assert_eq!(adapter.current_wallpaper().as_deref(), Some(applied1.as_str()));

        // Subsequent scene switch MUST keep the very first original wallpaper path
        let st2 = mgr
            .apply_for_scene("rain", "night", &profiles, None, 2)
            .unwrap();
        assert!(st2.active);
        assert_eq!(st2.original_wallpaper_path.as_deref(), Some(original.as_str()));
        assert_eq!(st2.last_scene_key.as_deref(), Some("rain_night"));
        let applied2 = st2.current_applied_path.clone().unwrap();
        assert!(applied2.ends_with("weather_live_rain_night.png"));
        assert_eq!(adapter.current_wallpaper().as_deref(), Some(applied2.as_str()));

        // Guaranteed exit restoration
        mgr.restore_original_on_exit();
        assert_eq!(adapter.current_wallpaper().as_deref(), Some(original.as_str()));
        let after_exit = mgr.status(profiles, 2);
        assert!(!after_exit.active);
        assert!(after_exit.current_applied_path.is_none());
    }

    #[test]
    fn test_pause_and_resume_queues_scene_updates() {
        let dir = TempDir::new().unwrap();
        let original = r"C:\Users\Tester\Pictures\desktop.png".to_string();
        let adapter = Arc::new(MockWallpaperAdapter::new(Some(original.clone())));
        let mgr = WallpaperManager::with_adapter(dir.path().join("wallpapers"), adapter.clone());
        let profiles = vec![make_procedural_profile(1, "自动氛围", "any")];

        mgr.update_config(
            &WallpaperConfigPatch {
                auto_switch: Some(true),
                low_power: Some(true),
                restore_on_exit: Some(false),
            },
            profiles.clone(),
            1,
        );

        let st1 = mgr
            .apply_for_scene("clear", "sunrise", &profiles, None, 1)
            .unwrap();
        let applied1 = st1.current_applied_path.clone().unwrap();
        assert_eq!(adapter.set_history().len(), 1);

        // Pause dynamic wallpaper
        let paused_status = mgr.set_paused(true, profiles.clone(), 1).unwrap();
        assert!(paused_status.paused);
        assert!(paused_status.active);

        // Scene change while paused must NOT call set_wallpaper
        let while_paused = mgr
            .apply_for_scene("snow", "night", &profiles, None, 1)
            .unwrap();
        assert!(while_paused.paused);
        assert_eq!(while_paused.current_applied_path.as_deref(), Some(applied1.as_str()));
        assert_eq!(adapter.set_history().len(), 1);

        // Resume applies the queued scene automatically
        let resumed = mgr.set_paused(false, profiles.clone(), 1).unwrap();
        assert!(!resumed.paused);
        assert_eq!(resumed.last_scene_key.as_deref(), Some("snow_night"));
        assert_eq!(adapter.set_history().len(), 2);
        assert!(adapter
            .current_wallpaper()
            .unwrap()
            .ends_with("weather_live_snow_night.png"));

        // Explicit restore_original still works even when restore_on_exit is false
        let restored = mgr.restore_original(profiles, 1).unwrap();
        assert!(!restored.active);
        assert_eq!(adapter.current_wallpaper().as_deref(), Some(original.as_str()));
    }

    #[test]
    fn test_custom_image_profile_preserved_and_missing_file_rejected() {
        let dir = TempDir::new().unwrap();
        let original = r"C:\Users\Tester\Pictures\base.jpg".to_string();
        let adapter = Arc::new(MockWallpaperAdapter::new(Some(original.clone())));
        let mgr = WallpaperManager::with_adapter(dir.path().join("wallpapers"), adapter.clone());

        // Create a user custom image outside output_dir with sentinel content
        let custom_file = dir.path().join("user_rain_photo.png");
        let sentinel_bytes = b"USER_CUSTOM_IMAGE_DO_NOT_MODIFY_BYTES_123456";
        fs::write(&custom_file, sentinel_bytes).unwrap();

        let missing_file = dir.path().join("does_not_exist.png");
        let profiles = vec![
            make_procedural_profile(1, "自动天气", "any"),
            make_custom_profile(2, "我的雨天照片", "rain", custom_file.clone()),
            make_custom_profile(3, "损坏路径", "snow", missing_file),
        ];

        // Rain scene auto-selects user's custom rain profile and passes file directly
        let st = mgr
            .apply_for_scene("rain", "day", &profiles, None, 1)
            .unwrap();
        assert!(st.active);
        assert_eq!(st.active_profile_id, Some(2));
        assert_eq!(
            st.current_applied_path.as_deref(),
            Some(custom_file.to_string_lossy().as_ref())
        );
        assert_eq!(
            adapter.current_wallpaper().as_deref(),
            Some(custom_file.to_string_lossy().as_ref())
        );
        // Verify user's custom image file was NEVER modified or overwritten!
        assert_eq!(fs::read(&custom_file).unwrap(), sentinel_bytes);

        // Missing custom image returns NotFound error cleanly
        let err = mgr
            .apply_for_scene("snow", "day", &profiles, Some(3), 1)
            .unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));

        // Exit restores original
        mgr.restore_original_on_exit();
        assert_eq!(adapter.current_wallpaper().as_deref(), Some(original.as_str()));
    }

    #[test]
    fn test_restore_on_exit_disabled_keeps_applied_wallpaper() {
        let dir = TempDir::new().unwrap();
        let original = r"C:\Users\Tester\Pictures\orig.jpg".to_string();
        let adapter = Arc::new(MockWallpaperAdapter::new(Some(original.clone())));
        let mgr = WallpaperManager::with_adapter(dir.path().join("wallpapers"), adapter.clone());
        let profiles = vec![make_procedural_profile(1, "自动氛围", "any")];

        mgr.update_config(
            &WallpaperConfigPatch {
                auto_switch: Some(true),
                low_power: Some(true),
                restore_on_exit: Some(false),
            },
            profiles.clone(),
            1,
        );

        let st = mgr
            .apply_for_scene("fog", "day", &profiles, None, 1)
            .unwrap();
        let applied = st.current_applied_path.unwrap();

        mgr.restore_original_on_exit();
        // Should NOT have reverted because restore_on_exit is false
        assert_eq!(adapter.current_wallpaper().as_deref(), Some(applied.as_str()));
    }

    #[test]
    fn test_clamp_bounds_and_1080p_render_sanity() {
        // Guard against negative isize->usize wraparound when primitives start off-screen.
        assert_eq!(clamp_bounds(-65.0, -63.0, 1280), None);
        assert_eq!(clamp_bounds(1285.0, 1290.0, 1280), None);
        assert_eq!(clamp_bounds(-10.0, 5.0, 1280), Some((0, 5)));
        assert_eq!(clamp_bounds(1275.0, 1290.0, 1280), Some((1275, 1279)));
        assert_eq!(clamp_bounds(f32::NAN, 10.0, 1280), None);

        let dir = TempDir::new().unwrap();
        let p = dir.path().join("weather_live_thunderstorm_night_1080p.png");
        render_atmospheric_wallpaper_png(&p, "thunderstorm", "night", false).unwrap();
        let decoded = image::open(&p).unwrap().to_rgb8();
        assert_eq!((decoded.width(), decoded.height()), (1920, 1080));
        // Verify genuine atmospheric gradient / cloud / rain variation (not flat or blank).
        let top_px = decoded.get_pixel(960, 10);
        let horizon_px = decoded.get_pixel(960, 1060);
        assert_ne!(top_px, horizon_px);
    }
}
