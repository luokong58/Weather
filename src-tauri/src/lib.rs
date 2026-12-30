pub mod commands;
pub mod database;
pub mod error;
pub mod models;
pub mod providers;
pub mod services;

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tracing::{info, warn};

use crate::commands::AppState;
use crate::database::Database;
use crate::services::window_manager;

fn show_and_focus_window(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit("window-visibility-changed", true);
}

fn hide_main_window(app: &AppHandle, window: &WebviewWindow) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Err(err) = window_manager::save_window_bounds(window, &state.db) {
            warn!("Failed to save window bounds before hiding: {}", err);
        }
    }
    let _ = window.hide();
    let _ = window.emit("window-visibility-changed", false);
}

fn toggle_main_window_visibility(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    let is_visible = window.is_visible().unwrap_or(false);
    let is_minimized = window.is_minimized().unwrap_or(false);

    if is_visible && !is_minimized {
        hide_main_window(app, &window);
    } else {
        show_and_focus_window(&window);
    }
}

fn handle_tray_menu_event(app: &AppHandle, menu_id: &str) {
    match menu_id {
        "show_hide" => {
            toggle_main_window_visibility(app);
        }
        "mode_compact" => {
            if let Some(window) = app.get_webview_window("main") {
                show_and_focus_window(&window);
                let _ = window.emit("tray-set-mode", "compact");
            }
        }
        "mode_expanded" => {
            if let Some(window) = app.get_webview_window("main") {
                show_and_focus_window(&window);
                let _ = window.emit("tray-set-mode", "expanded");
            }
        }
        "mode_detail" => {
            if let Some(window) = app.get_webview_window("main") {
                show_and_focus_window(&window);
                let _ = window.emit("tray-set-mode", "detail");
            }
        }
        "refresh" => {
            let _ = app.emit("tray-refresh", ());
        }
        "toggle_top" => {
            let _ = app.emit("tray-toggle-top", ());
        }
        "toggle_lock" => {
            let _ = app.emit("tray-toggle-lock", ());
        }
        "open_settings" => {
            if let Some(window) = app.get_webview_window("main") {
                show_and_focus_window(&window);
                let _ = window.emit("tray-open-settings", ());
            }
        }
        "quit" => {
            if let Some(state) = app.try_state::<AppState>() {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window_manager::save_window_bounds(&window, &state.db);
                }
                state.wallpaper.restore_original_on_exit();
                state.quitting.store(true, Ordering::SeqCst);
            }
            app.exit(0);
        }
        _ => {}
    }
}

fn build_system_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_hide = MenuItem::with_id(app, "show_hide", "显示 / 隐藏窗口", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let mode_compact =
        MenuItem::with_id(app, "mode_compact", "精简浮窗模式", true, None::<&str>)?;
    let mode_expanded =
        MenuItem::with_id(app, "mode_expanded", "展开小组件模式", true, None::<&str>)?;
    let mode_detail =
        MenuItem::with_id(app, "mode_detail", "完整详情中心", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let refresh = MenuItem::with_id(app, "refresh", "立即刷新天气", true, None::<&str>)?;
    let toggle_top = MenuItem::with_id(app, "toggle_top", "切换窗口置顶", true, None::<&str>)?;
    let toggle_lock = MenuItem::with_id(app, "toggle_lock", "切换位置锁定", true, None::<&str>)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let open_settings =
        MenuItem::with_id(app, "open_settings", "设置与偏好", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 Weather", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &sep1,
            &mode_compact,
            &mode_expanded,
            &mode_detail,
            &sep2,
            &refresh,
            &toggle_top,
            &toggle_lock,
            &sep3,
            &open_settings,
            &quit,
        ],
    )?;

    let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?;

    TrayIconBuilder::with_id("weather-tray")
        .icon(tray_icon)
        .tooltip("Weather - 桌面天气小组件")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            handle_tray_menu_event(app, event.id().as_ref());
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window_visibility(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

fn init_logging() {
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("weather_lib=info,warn"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_logging();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                show_and_focus_window(&window);
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let db = Arc::new(Database::open_default().map_err(|e| {
                std::io::Error::other(format!("Failed to initialize SQLite database: {}", e))
            })?);

            info!(
                "Weather database initialized (portable={})",
                db.is_portable()
            );

            let settings = db.get_settings().unwrap_or_default();
            let state = AppState::new(Arc::clone(&db), settings.position_locked);

            // Spawn Weather Event Bus subscriber task to relay events to frontend
            // and safely evaluate ambient/wallpaper auto-switch & automation rules.
            let mut bus_rx = state.event_bus.subscribe();
            let bus_app = app.handle().clone();
            let bus_db = Arc::clone(&state.db);
            let bus_event_bus = Arc::clone(&state.event_bus);
            let bus_wallpaper = Arc::clone(&state.wallpaper);

            tauri::async_runtime::spawn(async move {
                loop {
                    match bus_rx.recv().await {
                        Ok(event) => {
                            let _ = bus_app.emit("weather-event", &event);
                            match event.event_type.as_str() {
                                "WeatherUpdated" => {
                                    if let Some(city_id) = event.city_id {
                                        commands::v2::handle_weather_updated_event(
                                            &bus_app,
                                            &bus_db,
                                            &bus_event_bus,
                                            &bus_wallpaper,
                                            city_id,
                                            &event.event_id,
                                        )
                                        .await;
                                    }
                                }
                                "AlertTriggered" => {
                                    if let Some(city_id) = event.city_id {
                                        commands::v2::handle_alert_triggered_event(
                                            &bus_app,
                                            &bus_db,
                                            &bus_event_bus,
                                            city_id,
                                            &event.event_id,
                                        );
                                    }
                                }
                                _ => {}
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                            warn!(
                                "WeatherEventBus subscriber lagged and skipped {} events",
                                skipped
                            );
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                            break;
                        }
                    }
                }
            });

            app.manage(state);

            build_system_tray(app)?;

            if let Some(main_window) = app.get_webview_window("main") {
                if let Err(err) = window_manager::restore_window_bounds(&main_window, &settings) {
                    warn!("Failed to restore initial window bounds: {}", err);
                }
                let _ = main_window.show();
                let _ = main_window.emit("window-visibility-changed", true);
            }

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let is_quitting = window
                    .try_state::<AppState>()
                    .map(|s| s.quitting.load(Ordering::SeqCst))
                    .unwrap_or(false);

                if !is_quitting {
                    api.prevent_close();
                    if let Some(webview) = window.app_handle().get_webview_window(window.label()) {
                        hide_main_window(window.app_handle(), &webview);
                    } else {
                        let _ = window.hide();
                        let _ = window.emit("window-visibility-changed", false);
                    }
                }
            }
            WindowEvent::Moved(_) | WindowEvent::Resized(_) if window.label() == "main" => {
                if let Some(state) = window.try_state::<AppState>() {
                    let gen = state.bounds_save_gen.fetch_add(1, Ordering::SeqCst) + 1;
                    let gen_arc = Arc::clone(&state.bounds_save_gen);
                    let db = Arc::clone(&state.db);
                    let app_handle = window.app_handle().clone();

                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(400)).await;
                        if gen_arc.load(Ordering::SeqCst) == gen {
                            if let Some(webview) = app_handle.get_webview_window("main") {
                                if let Err(err) =
                                    window_manager::save_window_bounds(&webview, &db)
                                {
                                    warn!("Failed to persist window bounds: {}", err);
                                }
                            }
                        }
                    });
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::update_settings,
            commands::set_autostart,
            commands::get_autostart_status,
            commands::set_window_mode,
            commands::set_always_on_top,
            commands::set_position_locked,
            commands::save_window_bounds,
            commands::restore_window_bounds,
            commands::hide_to_tray,
            commands::quit_app,
            commands::list_cities,
            commands::search_cities,
            commands::add_city,
            commands::delete_city,
            commands::set_default_city,
            commands::reorder_cities,
            commands::detect_current_location,
            commands::get_weather_for_city,
            commands::refresh_all_cities_weather,
            commands::get_radar_manifest,
            commands::get_alerts_for_city,
            commands::get_historical_weather,
            commands::get_ai_config,
            commands::save_ai_config,
            commands::clear_ai_api_key,
            commands::test_ai_connection,
            commands::list_ai_conversations,
            commands::get_ai_messages,
            commands::delete_ai_conversation,
            commands::ask_ai_assistant,
            commands::get_database_info,
            commands::backup_database,
            commands::restore_database,
            commands::clear_weather_cache,
            commands::open_external_url,
            // Weather v1.5.0 & v2.0.0 IPC Commands
            commands::v2::list_recent_events,
            commands::v2::get_ambient_state,
            commands::v2::set_active_theme,
            commands::v2::set_auto_theme_enabled,
            commands::v2::get_wallpaper_status,
            commands::v2::apply_dynamic_wallpaper,
            commands::v2::pause_dynamic_wallpaper,
            commands::v2::restore_original_wallpaper,
            commands::v2::update_wallpaper_config,
            commands::v2::add_wallpaper_profile,
            commands::v2::delete_wallpaper_profile,
            commands::v2::get_lifestyle_recommendations,
            commands::v2::get_copilot_briefing,
            commands::v2::get_time_machine_timeline,
            commands::v2::get_annual_weather_report,
            commands::v2::list_calendar_sources,
            commands::v2::add_calendar_source,
            commands::v2::sync_calendar_source,
            commands::v2::revoke_calendar_source,
            commands::v2::delete_calendar_source,
            commands::v2::import_ics_content,
            commands::v2::list_calendar_events,
            commands::v2::add_calendar_event,
            commands::v2::delete_calendar_event,
            commands::v2::get_confidence_report,
            commands::v2::list_automation_rules,
            commands::v2::save_automation_rule,
            commands::v2::toggle_automation_rule,
            commands::v2::delete_automation_rule,
            commands::v2::test_automation_rule,
            commands::v2::list_automation_executions,
            commands::v2::list_travel_plans,
            commands::v2::create_travel_plan,
            commands::v2::delete_travel_plan,
            commands::v2::add_travel_destination,
            commands::v2::delete_travel_destination,
            commands::v2::refresh_travel_plan_weather,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Weather application")
        .run(|app_handle, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    state.wallpaper.restore_original_on_exit();
                }
            }
        });
}
