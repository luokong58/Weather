pub mod v2;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, NaiveDate, Utc};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tracing::{info, warn};

use crate::database::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AiAskRequest, AiAskResponse, AiConfig, AiConfigInput, AiConversation, AiMessage, AiTestResult,
    AutoLocationResult, City, CitySearchResult, DataSourceStatusRecord, DatabaseInfo,
    HistoricalWeatherResponse, NewCityInput, RadarManifest, UserSettings, WallpaperConfigPatch,
    WeatherAlertsResponse, WeatherBundle,
};
use crate::providers::ai::AiProvider;
use crate::providers::alerts::{meets_min_severity, AlertProviderRegistry};
use crate::providers::location::LocationProvider;
use crate::providers::open_meteo::OpenMeteoProvider;
use crate::providers::rainviewer::{
    parse_manifest_json, RainViewerProvider, RAINVIEWER_PROVIDER_ID,
};
use crate::services::calendar_service::CalendarService;
use crate::services::confidence_engine::ConfidenceEngine;
use crate::services::event_bus::WeatherEventBus;
use crate::services::rule_engine::{self, RuleIntent, WeatherContextSnapshot};
use crate::services::wallpaper_manager::WallpaperManager;
use crate::services::{secrets, weather_ambient, window_manager};

pub(crate) const WEATHER_CACHE_TYPE: &str = "forecast_bundle";
const ALERTS_CHECK_CACHE_TYPE: &str = "alerts_check";
const WEATHER_DATA_SOURCE: &str = "open_meteo_forecast";
const WEATHER_CACHE_TTL_SECS: i64 = 600;
const RADAR_CACHE_TTL_SECS: i64 = 300;
const ALERTS_CACHE_TTL_SECS: i64 = 300;
const FORCE_REFRESH_THROTTLE_SECS: u64 = 15;
const LOCAL_RECORD_MIN_INTERVAL_SECS: i64 = 600;
const OFFLINE_CACHE_WARNING: &str = "网络连接失败，当前显示离线缓存天气数据";
const HISTORICAL_SOURCE_LABEL: &str = "Open-Meteo 历史再分析数据 (Archive / ERA5)";
const LOCAL_RECORDS_SOURCE_LABEL: &str = "本机运行期间实况缓存记录 (SQLite)";
const HISTORICAL_DISCLAIMER: &str =
    "历史天气曲线来自 Open-Meteo 气象再分析归档数据（最近 2~5 天可能存在延迟）；本机记录仅包含 Weather 运行期间采集的实况缓存，两者分列展示、来源独立。";

pub struct AppState {
    pub db: Arc<Database>,
    pub open_meteo: OpenMeteoProvider,
    pub location: LocationProvider,
    pub rainviewer: RainViewerProvider,
    pub alerts: AlertProviderRegistry,
    pub ai: AiProvider,
    pub event_bus: Arc<WeatherEventBus>,
    pub wallpaper: Arc<WallpaperManager>,
    pub calendar: CalendarService,
    pub confidence: ConfidenceEngine,
    pub last_fetch_guard: Mutex<HashMap<i64, Instant>>,
    pub position_locked: AtomicBool,
    pub quitting: AtomicBool,
    pub bounds_save_gen: Arc<AtomicU64>,
}

impl AppState {
    pub fn new(db: Arc<Database>, position_locked: bool) -> Self {
        let event_bus = Arc::new(WeatherEventBus::new(Some(Arc::clone(&db))));
        let wallpaper_dir = db
            .db_path()
            .parent()
            .map(|dir| dir.join("wallpapers"))
            .unwrap_or_else(|| PathBuf::from("wallpapers"));
        let wallpaper = Arc::new(WallpaperManager::new(wallpaper_dir));

        let restored_patch = WallpaperConfigPatch {
            auto_switch: db
                .get_setting_raw("wallpaper_auto_switch")
                .ok()
                .flatten()
                .and_then(|v| v.parse::<bool>().ok()),
            low_power: db
                .get_setting_raw("wallpaper_low_power")
                .ok()
                .flatten()
                .and_then(|v| v.parse::<bool>().ok()),
            restore_on_exit: db
                .get_setting_raw("wallpaper_restore_on_exit")
                .ok()
                .flatten()
                .and_then(|v| v.parse::<bool>().ok()),
        };
        let _ = wallpaper.update_config(&restored_patch, Vec::new(), 1);

        Self {
            db,
            open_meteo: OpenMeteoProvider::new(),
            location: LocationProvider::new(),
            rainviewer: RainViewerProvider::new(),
            alerts: AlertProviderRegistry::new(),
            ai: AiProvider::new(),
            event_bus,
            wallpaper,
            calendar: CalendarService::new(),
            confidence: ConfidenceEngine::new(),
            last_fetch_guard: Mutex::new(HashMap::new()),
            position_locked: AtomicBool::new(position_locked),
            quitting: AtomicBool::new(false),
            bounds_save_gen: Arc::new(AtomicU64::new(0)),
        }
    }
}

pub(crate) fn is_unexpired(expires_at: &str) -> bool {
    DateTime::parse_from_rfc3339(expires_at)
        .map(|dt| dt.with_timezone(&Utc) > Utc::now())
        .unwrap_or(false)
}

pub(crate) fn city_display_name(city: &City) -> String {
    city.local_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(city.name.as_str())
        .to_string()
}

fn normalize_window_mode(mode: &str) -> AppResult<String> {
    match mode.trim() {
        "compact" => Ok("compact".to_string()),
        "expanded" => Ok("expanded".to_string()),
        "detail" => Ok("detail".to_string()),
        other => Err(AppError::Validation(format!("无效的窗口模式: {}", other))),
    }
}

pub(crate) fn truncate_chars(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        let prefix: String = trimmed.chars().take(max_chars).collect();
        format!("{}…", prefix)
    }
}

fn rule_intent_key(intent: RuleIntent) -> &'static str {
    match intent {
        RuleIntent::Summary => "summary",
        RuleIntent::Clothing => "clothing",
        RuleIntent::Commute => "commute",
        RuleIntent::Exercise => "exercise",
        RuleIntent::Laundry => "laundry",
        RuleIntent::RainRisk => "rain_risk",
        RuleIntent::Compare => "compare",
        RuleIntent::Travel => "travel",
        RuleIntent::History => "history",
    }
}

fn archive_forecast_runs(db: &Database, city_id: i64, bundle: &WeatherBundle) {
    let run_time = Utc::now().format("%Y-%m-%dT%H:00:00Z").to_string();
    for day in bundle.daily.iter().take(7) {
        if day.date.trim().is_empty() {
            continue;
        }
        if let Err(err) = db.record_forecast_run(
            city_id,
            WEATHER_DATA_SOURCE,
            &run_time,
            &day.date,
            Some(day.temperature_2m_max),
            Some(day.temperature_2m_min),
            day.precipitation_sum,
            day.precipitation_probability_max,
            day.wind_speed_10m_max,
            &bundle.data_source,
        ) {
            warn!(
                "Failed to archive forecast run for city {} ({}): {}",
                city_id, day.date, err
            );
        }
    }
}

pub(crate) async fn fetch_weather_bundle_for_city(
    state: &AppState,
    city_id: i64,
    force_refresh: bool,
) -> AppResult<WeatherBundle> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;

    let cache_entry = state.db.get_weather_cache(city_id, WEATHER_CACHE_TYPE)?;
    let (cached_bundle, cache_unexpired) = match cache_entry {
        Some((payload_json, _source, fetched_at, expires_at)) => {
            let parsed = serde_json::from_str::<WeatherBundle>(&payload_json)
                .ok()
                .map(|mut b| {
                    b.city = city.clone();
                    if b.fetched_at.trim().is_empty() {
                        b.fetched_at = fetched_at;
                    }
                    b
                });
            (parsed, is_unexpired(&expires_at))
        }
        None => (None, false),
    };

    if let Some(mut cached) = cached_bundle.clone() {
        if !force_refresh && cache_unexpired {
            cached.from_cache = true;
            cached.is_stale = false;
            cached.warning_message = None;
            return Ok(cached);
        }

        if force_refresh {
            let throttled = state
                .last_fetch_guard
                .lock()
                .ok()
                .and_then(|guard| guard.get(&city_id).copied())
                .map(|last| last.elapsed() < Duration::from_secs(FORCE_REFRESH_THROTTLE_SECS))
                .unwrap_or(false);

            if throttled {
                cached.from_cache = true;
                cached.is_stale = !cache_unexpired;
                cached.warning_message = None;
                return Ok(cached);
            }
        }
    }

    let started = Instant::now();
    let (forecast_res, aq_res) = tokio::join!(
        state.open_meteo.fetch_forecast(city.latitude, city.longitude),
        state
            .open_meteo
            .fetch_air_quality(city.latitude, city.longitude)
    );
    let latency_ms = started.elapsed().as_millis() as i64;
    let attempt_at = Utc::now().to_rfc3339();

    match forecast_res {
        Ok(forecast) => {
            let air_quality = match aq_res {
                Ok(aq) => {
                    let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                        source_id: "open_meteo_air_quality".to_string(),
                        display_name: "Open-Meteo 空气质量 (AQI / PM2.5)".to_string(),
                        model_version: "CAMS / Open-Meteo Air Quality".to_string(),
                        status: "healthy".to_string(),
                        last_success_at: Some(attempt_at.clone()),
                        last_attempt_at: Some(attempt_at.clone()),
                        latency_ms: Some(latency_ms),
                        data_delay_seconds: Some(0),
                        last_error: None,
                        updated_at: attempt_at.clone(),
                    });
                    Some(aq)
                }
                Err(err) => {
                    warn!(
                        "Air quality request failed for city {} (continuing with forecast): {}",
                        city_id, err
                    );
                    let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                        source_id: "open_meteo_air_quality".to_string(),
                        display_name: "Open-Meteo 空气质量 (AQI / PM2.5)".to_string(),
                        model_version: "CAMS / Open-Meteo Air Quality".to_string(),
                        status: "degraded".to_string(),
                        last_success_at: None,
                        last_attempt_at: Some(attempt_at.clone()),
                        latency_ms: Some(latency_ms),
                        data_delay_seconds: None,
                        last_error: Some(err.to_string()),
                        updated_at: attempt_at.clone(),
                    });
                    None
                }
            };

            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: WEATHER_DATA_SOURCE.to_string(),
                display_name: "Open-Meteo 实时与预报".to_string(),
                model_version: "Open-Meteo Best Match (ECMWF/GFS/ICON)".to_string(),
                status: "healthy".to_string(),
                last_success_at: Some(attempt_at.clone()),
                last_attempt_at: Some(attempt_at.clone()),
                latency_ms: Some(latency_ms),
                data_delay_seconds: Some(0),
                last_error: None,
                updated_at: attempt_at.clone(),
            });

            let bundle = WeatherBundle {
                city: city.clone(),
                timezone: forecast.timezone,
                utc_offset_seconds: forecast.utc_offset_seconds,
                current: forecast.current,
                hourly: forecast.hourly,
                daily: forecast.daily,
                air_quality,
                data_source: WEATHER_DATA_SOURCE.to_string(),
                from_cache: false,
                is_stale: false,
                fetched_at: attempt_at,
                warning_message: None,
            };

            if let Ok(payload_json) = serde_json::to_string(&bundle) {
                if let Err(err) = state.db.upsert_weather_cache(
                    city_id,
                    WEATHER_CACHE_TYPE,
                    &payload_json,
                    WEATHER_DATA_SOURCE,
                    WEATHER_CACHE_TTL_SECS,
                ) {
                    warn!("Failed to cache weather bundle for city {}: {}", city_id, err);
                }
            }

            if let Err(err) = state.db.insert_weather_record_throttled(
                city_id,
                &bundle.current,
                LOCAL_RECORD_MIN_INTERVAL_SECS,
            ) {
                warn!(
                    "Failed to append local weather record for city {}: {}",
                    city_id, err
                );
            }

            archive_forecast_runs(&state.db, city_id, &bundle);

            if let Ok(mut guard) = state.last_fetch_guard.lock() {
                guard.insert(city_id, Instant::now());
            }

            Ok(bundle)
        }
        Err(err) => {
            let status_label = if cached_bundle.is_some() {
                "degraded"
            } else {
                "offline"
            };
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: WEATHER_DATA_SOURCE.to_string(),
                display_name: "Open-Meteo 实时与预报".to_string(),
                model_version: "Open-Meteo Best Match (ECMWF/GFS/ICON)".to_string(),
                status: status_label.to_string(),
                last_success_at: None,
                last_attempt_at: Some(attempt_at.clone()),
                latency_ms: Some(latency_ms),
                data_delay_seconds: None,
                last_error: Some(err.to_string()),
                updated_at: attempt_at,
            });

            if let Some(mut stale) = cached_bundle {
                warn!(
                    "Live weather fetch failed for city {}; serving stale cache: {}",
                    city_id, err
                );
                stale.from_cache = true;
                stale.is_stale = true;
                stale.warning_message = Some(OFFLINE_CACHE_WARNING.to_string());
                Ok(stale)
            } else {
                Err(err)
            }
        }
    }
}

// ============================================================================
// Settings & System Commands
// ============================================================================

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<UserSettings> {
    let settings = state.db.get_settings()?;
    state
        .position_locked
        .store(settings.position_locked, Ordering::SeqCst);
    Ok(settings)
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    mut settings: UserSettings,
) -> AppResult<UserSettings> {
    let existing = state.db.get_settings().unwrap_or_default();

    // Preserve authoritative window bounds tracked by window_manager so frontend setting toggles
    // never wipe out the user's latest dragged position/size.
    if existing.window_x.is_some() {
        settings.window_x = existing.window_x;
    }
    if existing.window_y.is_some() {
        settings.window_y = existing.window_y;
    }
    if existing.window_width.is_some() {
        settings.window_width = existing.window_width;
    }
    if existing.window_height.is_some() {
        settings.window_height = existing.window_height;
    }

    settings.widget_opacity = if settings.widget_opacity.is_finite() {
        settings.widget_opacity.clamp(0.2, 1.0)
    } else {
        0.92
    };
    settings.ai_temperature = if settings.ai_temperature.is_finite() {
        settings.ai_temperature.clamp(0.0, 2.0)
    } else {
        0.4
    };
    if settings.window_mode != "compact"
        && settings.window_mode != "expanded"
        && settings.window_mode != "detail"
    {
        settings.window_mode = existing.window_mode;
    }

    state
        .position_locked
        .store(settings.position_locked, Ordering::SeqCst);
    state.db.save_settings(&settings)
}

#[tauri::command]
pub fn set_autostart(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> AppResult<bool> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|e| AppError::ExternalService(format!("启用开机自启失败: {}", e)))?;
    } else {
        manager
            .disable()
            .map_err(|e| AppError::ExternalService(format!("关闭开机自启失败: {}", e)))?;
    }

    let actual = manager.is_enabled().unwrap_or(enabled);
    if let Ok(mut settings) = state.db.get_settings() {
        settings.launch_at_startup = actual;
        let _ = state.db.save_settings(&settings);
    }

    Ok(actual)
}

#[tauri::command]
pub fn get_autostart_status(app: AppHandle) -> AppResult<bool> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| AppError::ExternalService(format!("读取开机自启状态失败: {}", e)))
}

// ============================================================================
// Window & Tray Commands
// ============================================================================

#[tauri::command]
pub fn set_window_mode(
    window: WebviewWindow,
    state: State<'_, AppState>,
    mode: String,
    width: Option<u32>,
    height: Option<u32>,
) -> AppResult<()> {
    let normalized_mode = normalize_window_mode(&mode)?;
    let mut settings = state.db.get_settings()?;

    let (resolved_w, resolved_h) = match (width, height) {
        (Some(w), Some(h)) => (Some(w), Some(h)),
        _ => {
            let (dw, dh) =
                window_manager::default_size_for_mode(&normalized_mode, &settings.widget_size);
            (Some(width.unwrap_or(dw)), Some(height.unwrap_or(dh)))
        }
    };

    window_manager::apply_window_mode(&window, &normalized_mode, resolved_w, resolved_h)?;

    settings.window_mode = normalized_mode;
    let _ = state.db.save_settings(&settings);
    let _ = window_manager::save_window_bounds(&window, &state.db);
    Ok(())
}

#[tauri::command]
pub fn set_always_on_top(
    window: WebviewWindow,
    state: State<'_, AppState>,
    always_on_top: bool,
) -> AppResult<()> {
    window
        .set_always_on_top(always_on_top)
        .map_err(|e| AppError::Window(format!("设置窗口置顶状态失败: {}", e)))?;

    if let Ok(mut settings) = state.db.get_settings() {
        settings.always_on_top = always_on_top;
        let _ = state.db.save_settings(&settings);
    }
    Ok(())
}

#[tauri::command]
pub fn set_position_locked(state: State<'_, AppState>, locked: bool) -> AppResult<()> {
    state.position_locked.store(locked, Ordering::SeqCst);
    if let Ok(mut settings) = state.db.get_settings() {
        settings.position_locked = locked;
        let _ = state.db.save_settings(&settings);
    }
    Ok(())
}

#[tauri::command]
pub fn save_window_bounds(window: WebviewWindow, state: State<'_, AppState>) -> AppResult<()> {
    window_manager::save_window_bounds(&window, &state.db)
}

#[tauri::command]
pub fn restore_window_bounds(window: WebviewWindow, state: State<'_, AppState>) -> AppResult<()> {
    let settings = state.db.get_settings()?;
    window_manager::restore_window_bounds(&window, &settings)
}

#[tauri::command]
pub fn hide_to_tray(window: WebviewWindow, state: State<'_, AppState>) -> AppResult<()> {
    let _ = window_manager::save_window_bounds(&window, &state.db);
    window
        .hide()
        .map_err(|e| AppError::Window(format!("隐藏窗口到托盘失败: {}", e)))?;
    let _ = window.emit("window-visibility-changed", false);
    Ok(())
}

#[tauri::command]
pub fn quit_app(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window_manager::save_window_bounds(&window, &state.db);
    }
    state.wallpaper.restore_original_on_exit();
    state.quitting.store(true, Ordering::SeqCst);
    app.exit(0);
    Ok(())
}

// ============================================================================
// Cities & Geolocation Commands
// ============================================================================

#[tauri::command]
pub fn list_cities(state: State<'_, AppState>) -> AppResult<Vec<City>> {
    state.db.list_cities()
}

#[tauri::command]
pub async fn search_cities(
    state: State<'_, AppState>,
    query: String,
    language: Option<String>,
) -> AppResult<Vec<CitySearchResult>> {
    state
        .open_meteo
        .search_cities(&query, language.as_deref())
        .await
}

#[tauri::command]
pub fn add_city(state: State<'_, AppState>, input: NewCityInput) -> AppResult<City> {
    state.db.add_city(&input)
}

#[tauri::command]
pub fn delete_city(state: State<'_, AppState>, city_id: i64) -> AppResult<()> {
    if let Ok(mut guard) = state.last_fetch_guard.lock() {
        guard.remove(&city_id);
    }
    state.db.delete_city(city_id)
}

#[tauri::command]
pub fn set_default_city(state: State<'_, AppState>, city_id: i64) -> AppResult<Vec<City>> {
    state.db.set_default_city(city_id)
}

#[tauri::command]
pub fn reorder_cities(state: State<'_, AppState>, city_ids: Vec<i64>) -> AppResult<Vec<City>> {
    state.db.reorder_cities(&city_ids)
}

#[tauri::command]
pub async fn detect_current_location(state: State<'_, AppState>) -> AppResult<AutoLocationResult> {
    state.location.detect_location().await
}

// ============================================================================
// Weather Forecast & Air Quality Commands
// ============================================================================

#[tauri::command]
pub async fn get_weather_for_city(
    state: State<'_, AppState>,
    city_id: i64,
    force_refresh: Option<bool>,
) -> AppResult<WeatherBundle> {
    let force = force_refresh.unwrap_or(false);
    let bundle = fetch_weather_bundle_for_city(&state, city_id, force).await?;

    if bundle.from_cache {
        let existing_sources = state.db.list_data_source_statuses().unwrap_or_default();
        if !existing_sources
            .iter()
            .any(|s| s.source_id == WEATHER_DATA_SOURCE)
        {
            let now = Utc::now().to_rfc3339();
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: WEATHER_DATA_SOURCE.to_string(),
                display_name: "Open-Meteo 实时与预报".to_string(),
                model_version: "Open-Meteo Best Match (ECMWF/GFS/ICON)".to_string(),
                status: if bundle.is_stale {
                    "degraded".to_string()
                } else {
                    "healthy".to_string()
                },
                last_success_at: Some(bundle.fetched_at.clone()),
                last_attempt_at: Some(now.clone()),
                latency_ms: None,
                data_delay_seconds: Some(0),
                last_error: bundle.warning_message.clone(),
                updated_at: now,
            });
        }
        archive_forecast_runs(&state.db, city_id, &bundle);
    }

    let (scene, solar_phase) = weather_ambient::scene_and_phase_from_bundle(&bundle);
    let dedup_key = if force && !bundle.from_cache {
        None
    } else {
        Some(format!(
            "weather:{}:{}:{:.1}:{}",
            city_id,
            bundle.current.time,
            bundle.current.temperature_2m,
            bundle.current.weather_code
        ))
    };

    state.event_bus.publish(
        "WeatherUpdated",
        Some(city_id),
        &bundle.data_source,
        json!({
            "cityId": city_id,
            "cityName": city_display_name(&bundle.city),
            "temperature": bundle.current.temperature_2m,
            "apparentTemperature": bundle.current.apparent_temperature,
            "weatherCode": bundle.current.weather_code,
            "scene": scene,
            "solarPhase": solar_phase,
            "fromCache": bundle.from_cache,
            "isStale": bundle.is_stale,
            "fetchedAt": bundle.fetched_at,
        }),
        dedup_key.as_deref(),
    );

    Ok(bundle)
}

#[tauri::command]
pub async fn refresh_all_cities_weather(state: State<'_, AppState>) -> AppResult<Vec<WeatherBundle>> {
    let cities = state.db.list_cities()?;
    let mut bundles = Vec::with_capacity(cities.len());
    let mut last_err: Option<AppError> = None;

    for city in cities {
        match fetch_weather_bundle_for_city(&state, city.id, true).await {
            Ok(bundle) => {
                let (scene, solar_phase) = weather_ambient::scene_and_phase_from_bundle(&bundle);
                state.event_bus.publish(
                    "WeatherUpdated",
                    Some(city.id),
                    &bundle.data_source,
                    json!({
                        "cityId": city.id,
                        "cityName": city_display_name(&bundle.city),
                        "temperature": bundle.current.temperature_2m,
                        "weatherCode": bundle.current.weather_code,
                        "scene": scene,
                        "solarPhase": solar_phase,
                        "fromCache": bundle.from_cache,
                        "fetchedAt": bundle.fetched_at,
                    }),
                    None,
                );
                bundles.push(bundle);
            }
            Err(err) => {
                warn!("Failed to refresh weather for city {}: {}", city.id, err);
                last_err = Some(err);
            }
        }
    }

    if bundles.is_empty() {
        if let Some(err) = last_err {
            return Err(err);
        }
    }

    Ok(bundles)
}

// ============================================================================
// Radar Command
// ============================================================================

#[tauri::command]
pub async fn get_radar_manifest(
    state: State<'_, AppState>,
    force_refresh: Option<bool>,
) -> AppResult<RadarManifest> {
    let force = force_refresh.unwrap_or(false);
    let cached = state.db.get_radar_cache(RAINVIEWER_PROVIDER_ID)?;

    if !force {
        if let Some((_, _, frames_json, fetched_at, expires_at)) = cached.as_ref() {
            if is_unexpired(expires_at) {
                if let Ok(manifest) = parse_manifest_json(frames_json, true, fetched_at.clone()) {
                    return Ok(manifest);
                }
            }
        }
    }

    match state.rainviewer.fetch_manifest_with_raw().await {
        Ok((manifest, raw_json)) => {
            if let Err(err) = state.db.upsert_radar_cache(
                RAINVIEWER_PROVIDER_ID,
                &manifest.host,
                manifest.generated_at,
                &raw_json,
                RADAR_CACHE_TTL_SECS,
            ) {
                warn!("Failed to persist RainViewer radar cache: {}", err);
            }
            Ok(manifest)
        }
        Err(err) => {
            if let Some((_host, _generated_at, frames_json, fetched_at, _expires_at)) = cached {
                if let Ok(manifest) = parse_manifest_json(&frames_json, true, fetched_at) {
                    warn!(
                        "Live RainViewer manifest request failed; returning cached manifest: {}",
                        err
                    );
                    return Ok(manifest);
                }
            }
            Err(err)
        }
    }
}

// ============================================================================
// Weather Alerts Command (with Windows Desktop Notification Dispatch)
// ============================================================================

#[tauri::command]
pub async fn get_alerts_for_city(
    app: AppHandle,
    state: State<'_, AppState>,
    city_id: i64,
    force_refresh: Option<bool>,
) -> AppResult<WeatherAlertsResponse> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;
    let force = force_refresh.unwrap_or(false);

    let Some(provider) =
        state
            .alerts
            .find_provider(city.latitude, city.longitude, &city.country_code)
    else {
        let outcome = state.alerts.fetch_for_city(&city).await?;
        let (active_alerts, resolved_alerts) = state.db.list_weather_alerts(city_id)?;
        return Ok(WeatherAlertsResponse {
            city_id,
            supported: outcome.supported,
            provider_name: outcome.provider_name,
            coverage_notice: outcome.coverage_notice,
            active_alerts,
            resolved_alerts,
            newly_triggered: vec![],
            fetched_at: Utc::now().to_rfc3339(),
        });
    };

    let provider_id = provider.provider_id().to_string();
    let provider_name = provider.provider_display_name().to_string();
    let default_notice = format!(
        "已接入官方气象预警数据源：{}（仅展示官方实时生效预警，空列表表示当前无生效预警）。",
        provider_name
    );

    let check_cache = state.db.get_weather_cache(city_id, ALERTS_CHECK_CACHE_TYPE)?;
    if !force {
        if let Some((_payload, _source, fetched_at, expires_at)) = check_cache.as_ref() {
            if is_unexpired(expires_at) {
                let (active_alerts, resolved_alerts) = state.db.list_weather_alerts(city_id)?;
                return Ok(WeatherAlertsResponse {
                    city_id,
                    supported: true,
                    provider_name,
                    coverage_notice: default_notice,
                    active_alerts,
                    resolved_alerts,
                    newly_triggered: vec![],
                    fetched_at: fetched_at.clone(),
                });
            }
        }
    }

    let started = Instant::now();
    match state.alerts.fetch_for_city(&city).await {
        Ok(outcome) => {
            let latency_ms = started.elapsed().as_millis() as i64;
            let now = Utc::now().to_rfc3339();
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: format!("alerts_{}", provider_id),
                display_name: format!("官方气象预警 · {}", provider_name),
                model_version: provider_id.clone(),
                status: "healthy".to_string(),
                last_success_at: Some(now.clone()),
                last_attempt_at: Some(now.clone()),
                latency_ms: Some(latency_ms),
                data_delay_seconds: Some(0),
                last_error: None,
                updated_at: now,
            });

            let (active_alerts, resolved_alerts, unnotified) =
                state
                    .db
                    .sync_weather_alerts(city_id, &outcome.provider_id, &outcome.alerts)?;

            let _ = state.db.upsert_weather_cache(
                city_id,
                ALERTS_CHECK_CACHE_TYPE,
                "{\"ok\":true}",
                &provider_id,
                ALERTS_CACHE_TTL_SECS,
            );

            let settings = state.db.get_settings().unwrap_or_default();
            let city_label = city_display_name(&city);
            let mut notified_uids = Vec::new();

            for alert in &unnotified {
                let dedup_key = format!("alert:{}:{}", city_id, alert.alert_uid);
                state.event_bus.publish(
                    "AlertTriggered",
                    Some(city_id),
                    &outcome.provider_id,
                    json!({
                        "cityId": city_id,
                        "cityName": city_label,
                        "alertUid": alert.alert_uid,
                        "event": alert.event,
                        "severity": alert.severity,
                        "headline": alert.headline,
                        "provider": alert.provider,
                    }),
                    Some(&dedup_key),
                );
            }

            if settings.notifications_enabled {
                for alert in &unnotified {
                    if meets_min_severity(&alert.severity, &settings.alert_min_severity) {
                        let title = format!("气象预警 · {} ({})", city_label, alert.severity);
                        let body = if alert.headline.trim().is_empty() {
                            alert.event.clone()
                        } else {
                            alert.headline.clone()
                        };

                        if let Err(err) = app.notification().builder().title(title).body(body).show()
                        {
                            warn!(
                                "Failed to show Windows notification for alert {}: {}",
                                alert.alert_uid, err
                            );
                        }
                        notified_uids.push(alert.alert_uid.clone());
                    }
                }
            }

            if !notified_uids.is_empty() {
                if let Err(err) = state.db.mark_alerts_notified(&notified_uids) {
                    warn!("Failed to mark alerts as notified in SQLite: {}", err);
                }
            }

            let (refreshed_active, refreshed_resolved) = if !notified_uids.is_empty() {
                state
                    .db
                    .list_weather_alerts(city_id)
                    .unwrap_or((active_alerts, resolved_alerts))
            } else {
                (active_alerts, resolved_alerts)
            };

            Ok(WeatherAlertsResponse {
                city_id,
                supported: outcome.supported,
                provider_name: outcome.provider_name,
                coverage_notice: outcome.coverage_notice,
                active_alerts: refreshed_active,
                resolved_alerts: refreshed_resolved,
                newly_triggered: unnotified,
                fetched_at: Utc::now().to_rfc3339(),
            })
        }
        Err(err) => {
            let latency_ms = started.elapsed().as_millis() as i64;
            let (active_alerts, resolved_alerts) = state.db.list_weather_alerts(city_id)?;
            let has_fallback =
                !active_alerts.is_empty() || !resolved_alerts.is_empty() || check_cache.is_some();
            let now = Utc::now().to_rfc3339();
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: format!("alerts_{}", provider_id),
                display_name: format!("官方气象预警 · {}", provider_name),
                model_version: provider_id.clone(),
                status: if has_fallback {
                    "degraded".to_string()
                } else {
                    "offline".to_string()
                },
                last_success_at: None,
                last_attempt_at: Some(now.clone()),
                latency_ms: Some(latency_ms),
                data_delay_seconds: None,
                last_error: Some(err.to_string()),
                updated_at: now,
            });

            if has_fallback {
                warn!(
                    "Live alerts fetch failed for city {}; serving cached alerts: {}",
                    city_id, err
                );
                let cached_time = check_cache
                    .map(|(_, _, fetched_at, _)| fetched_at)
                    .unwrap_or_else(|| Utc::now().to_rfc3339());
                Ok(WeatherAlertsResponse {
                    city_id,
                    supported: true,
                    provider_name,
                    coverage_notice: format!(
                        "{}（当前网络异常，暂显示本地缓存预警记录）",
                        default_notice
                    ),
                    active_alerts,
                    resolved_alerts,
                    newly_triggered: vec![],
                    fetched_at: cached_time,
                })
            } else {
                Err(err)
            }
        }
    }
}

// ============================================================================
// Historical Weather & Local Records Command
// ============================================================================

#[tauri::command]
pub async fn get_historical_weather(
    state: State<'_, AppState>,
    city_id: i64,
    start_date: String,
    end_date: String,
    force_refresh: Option<bool>,
) -> AppResult<HistoricalWeatherResponse> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;

    let start = NaiveDate::parse_from_str(start_date.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::Validation("开始日期格式无效，请使用 YYYY-MM-DD".to_string()))?;
    let end = NaiveDate::parse_from_str(end_date.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::Validation("结束日期格式无效，请使用 YYYY-MM-DD".to_string()))?;

    if start > end {
        return Err(AppError::Validation(
            "开始日期不能晚于结束日期".to_string(),
        ));
    }

    let start_str = start.format("%Y-%m-%d").to_string();
    let end_str = end.format("%Y-%m-%d").to_string();
    let force = force_refresh.unwrap_or(false);

    let local_records = state.db.list_weather_records(city_id, &start_str, &end_str)?;
    let cached_days = state.db.list_weather_history(city_id, &start_str, &end_str)?;

    let archive_cutoff = Local::now().date_naive() - chrono::Duration::days(2);
    let expected_end = end.min(archive_cutoff);
    let expected_days = if expected_end >= start {
        (expected_end - start).num_days() + 1
    } else {
        0
    };

    if !force && !cached_days.is_empty() && (cached_days.len() as i64) >= expected_days {
        return Ok(HistoricalWeatherResponse {
            city_id,
            start_date: start_str,
            end_date: end_str,
            historical_days: cached_days,
            local_records,
            historical_source_label: HISTORICAL_SOURCE_LABEL.to_string(),
            local_records_source_label: LOCAL_RECORDS_SOURCE_LABEL.to_string(),
            disclaimer: HISTORICAL_DISCLAIMER.to_string(),
            from_cache: true,
        });
    }

    match state
        .open_meteo
        .fetch_historical(city.latitude, city.longitude, &start_str, &end_str)
        .await
    {
        Ok(days) => {
            if !days.is_empty() {
                if let Err(err) = state.db.upsert_weather_history(city_id, &days) {
                    warn!("Failed to persist historical weather for city {}: {}", city_id, err);
                }
            }
            let merged_days = state
                .db
                .list_weather_history(city_id, &start_str, &end_str)
                .unwrap_or(days);

            Ok(HistoricalWeatherResponse {
                city_id,
                start_date: start_str,
                end_date: end_str,
                historical_days: merged_days,
                local_records,
                historical_source_label: HISTORICAL_SOURCE_LABEL.to_string(),
                local_records_source_label: LOCAL_RECORDS_SOURCE_LABEL.to_string(),
                disclaimer: HISTORICAL_DISCLAIMER.to_string(),
                from_cache: false,
            })
        }
        Err(err) => {
            if !cached_days.is_empty() || !local_records.is_empty() {
                warn!(
                    "Live historical archive request failed for city {}; serving local cache: {}",
                    city_id, err
                );
                Ok(HistoricalWeatherResponse {
                    city_id,
                    start_date: start_str,
                    end_date: end_str,
                    historical_days: cached_days,
                    local_records,
                    historical_source_label: HISTORICAL_SOURCE_LABEL.to_string(),
                    local_records_source_label: LOCAL_RECORDS_SOURCE_LABEL.to_string(),
                    disclaimer: format!(
                        "{}（网络连接失败，当前仅展示本地已缓存的历史与实况记录）",
                        HISTORICAL_DISCLAIMER
                    ),
                    from_cache: true,
                })
            } else {
                Err(err)
            }
        }
    }
}

// ============================================================================
// AI Assistant & Secure Credential Commands
// ============================================================================

#[tauri::command]
pub fn get_ai_config(state: State<'_, AppState>) -> AppResult<AiConfig> {
    let settings = state.db.get_settings()?;
    Ok(AiConfig {
        base_url: settings.ai_base_url,
        model: settings.ai_model,
        has_api_key: secrets::has_ai_api_key(),
        temperature: settings.ai_temperature,
    })
}

#[tauri::command]
pub fn save_ai_config(
    state: State<'_, AppState>,
    input: AiConfigInput,
) -> AppResult<AiConfig> {
    let base_url = input.base_url.trim();
    let model = input.model.trim();
    if base_url.is_empty() {
        return Err(AppError::Validation("AI 接口地址 (Base URL) 不能为空".to_string()));
    }
    if !(base_url.starts_with("https://") || base_url.starts_with("http://")) {
        return Err(AppError::Validation(
            "AI 接口地址必须以 http:// 或 https:// 开头".to_string(),
        ));
    }
    if model.is_empty() {
        return Err(AppError::Validation("AI 模型名称不能为空".to_string()));
    }

    if let Some(ref raw_key) = input.api_key {
        let trimmed_key = raw_key.trim();
        if !trimmed_key.is_empty() {
            secrets::save_ai_api_key(trimmed_key)?;
        }
    }

    let mut settings = state.db.get_settings()?;
    settings.ai_base_url = base_url.to_string();
    settings.ai_model = model.to_string();
    if let Some(temp) = input.temperature {
        if temp.is_finite() {
            settings.ai_temperature = temp.clamp(0.0, 2.0);
        }
    }
    let saved = state.db.save_settings(&settings)?;

    Ok(AiConfig {
        base_url: saved.ai_base_url,
        model: saved.ai_model,
        has_api_key: secrets::has_ai_api_key(),
        temperature: saved.ai_temperature,
    })
}

#[tauri::command]
pub fn clear_ai_api_key(state: State<'_, AppState>) -> AppResult<AiConfig> {
    secrets::clear_ai_api_key()?;
    let settings = state.db.get_settings()?;
    Ok(AiConfig {
        base_url: settings.ai_base_url,
        model: settings.ai_model,
        has_api_key: false,
        temperature: settings.ai_temperature,
    })
}

#[tauri::command]
pub async fn test_ai_connection(state: State<'_, AppState>) -> AppResult<AiTestResult> {
    let settings = state.db.get_settings()?;
    let Some(api_key) = secrets::get_ai_api_key()? else {
        return Ok(AiTestResult {
            ok: false,
            latency_ms: 0,
            model: settings.ai_model,
            message: "尚未配置 AI API Key，请先输入并保存后再测试连接。".to_string(),
        });
    };

    state
        .ai
        .test_connection(&settings.ai_base_url, &settings.ai_model, &api_key)
        .await
}

#[tauri::command]
pub fn list_ai_conversations(state: State<'_, AppState>) -> AppResult<Vec<AiConversation>> {
    state.db.list_ai_conversations()
}

#[tauri::command]
pub fn get_ai_messages(
    state: State<'_, AppState>,
    conversation_id: i64,
) -> AppResult<Vec<AiMessage>> {
    state.db.list_ai_messages(conversation_id)
}

#[tauri::command]
pub fn delete_ai_conversation(
    state: State<'_, AppState>,
    conversation_id: i64,
) -> AppResult<()> {
    state.db.delete_ai_conversation(conversation_id)
}

#[tauri::command]
pub async fn ask_ai_assistant(
    state: State<'_, AppState>,
    request: AiAskRequest,
) -> AppResult<AiAskResponse> {
    let started = Instant::now();
    let prompt = request.prompt.trim();
    if prompt.is_empty() {
        return Err(AppError::Validation("提问内容不能为空".to_string()));
    }

    let primary_city = state
        .db
        .get_city(request.city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", request.city_id)))?;
    let settings = state.db.get_settings()?;
    let detected_intent = rule_engine::detect_intent(prompt, request.intent.as_deref());
    let intent_key = rule_intent_key(detected_intent);

    let primary_weather = fetch_weather_bundle_for_city(&state, primary_city.id, false)
        .await
        .ok();

    let active_alerts = state
        .db
        .list_weather_alerts(primary_city.id)
        .map(|(active, _)| active)
        .unwrap_or_default();

    // Collect comparison cities if explicitly requested or inferred from compare intent
    let mut compare_ids: Vec<i64> = request.compare_city_ids.clone().unwrap_or_default();
    if compare_ids.is_empty() && detected_intent == RuleIntent::Compare {
        if let Ok(all_cities) = state.db.list_cities() {
            compare_ids = all_cities
                .into_iter()
                .filter(|c| c.id != primary_city.id)
                .take(4)
                .map(|c| c.id)
                .collect();
        }
    }

    let mut seen_compare = HashSet::new();
    seen_compare.insert(primary_city.id);
    let mut comparison_cities = Vec::new();
    for cid in compare_ids.into_iter().take(5) {
        if !seen_compare.insert(cid) {
            continue;
        }
        if let Ok(bundle) = fetch_weather_bundle_for_city(&state, cid, false).await {
            comparison_cities.push(bundle);
        }
    }

    // Collect historical reanalysis & local runtime records when requested or history intent detected
    let (historical_days, local_records) = match (
        request.history_start_date.as_deref().map(str::trim),
        request.history_end_date.as_deref().map(str::trim),
    ) {
        (Some(start), Some(end)) if !start.is_empty() && !end.is_empty() => {
            let mut days = state
                .db
                .list_weather_history(primary_city.id, start, end)
                .unwrap_or_default();
            if days.is_empty() {
                if let Ok(fetched) = state
                    .open_meteo
                    .fetch_historical(primary_city.latitude, primary_city.longitude, start, end)
                    .await
                {
                    let _ = state.db.upsert_weather_history(primary_city.id, &fetched);
                    days = fetched;
                }
            }
            let records = state
                .db
                .list_weather_records(primary_city.id, start, end)
                .unwrap_or_default();
            (days, records)
        }
        _ if detected_intent == RuleIntent::History => {
            let today = Local::now().date_naive();
            let start = (today - chrono::Duration::days(9))
                .format("%Y-%m-%d")
                .to_string();
            let archive_end = (today - chrono::Duration::days(2))
                .format("%Y-%m-%d")
                .to_string();
            let today_str = today.format("%Y-%m-%d").to_string();

            let mut days = state
                .db
                .list_weather_history(primary_city.id, &start, &today_str)
                .unwrap_or_default();
            if days.is_empty() {
                if let Ok(fetched) = state
                    .open_meteo
                    .fetch_historical(
                        primary_city.latitude,
                        primary_city.longitude,
                        &start,
                        &archive_end,
                    )
                    .await
                {
                    let _ = state.db.upsert_weather_history(primary_city.id, &fetched);
                    days = fetched;
                }
            }
            let records = state
                .db
                .list_weather_records(primary_city.id, &start, &today_str)
                .unwrap_or_default();
            (days, records)
        }
        _ => {
            let today = Local::now().date_naive();
            let start = (today - chrono::Duration::days(7))
                .format("%Y-%m-%d")
                .to_string();
            let end = today.format("%Y-%m-%d").to_string();
            let records = state
                .db
                .list_weather_records(primary_city.id, &start, &end)
                .unwrap_or_default();
            (Vec::new(), records)
        }
    };

    let ctx = WeatherContextSnapshot {
        primary_city: primary_city.clone(),
        weather: primary_weather,
        active_alerts,
        comparison_cities,
        historical_days,
        local_records,
        temperature_unit: settings.temperature_unit.clone(),
        wind_speed_unit: settings.wind_speed_unit.clone(),
    };

    // Resolve existing conversation or create a new one
    let conversation_id = match request.conversation_id {
        Some(existing_id) if state.db.list_ai_messages(existing_id).is_ok() => existing_id,
        _ => {
            let title = format!(
                "{} · {}",
                city_display_name(&primary_city),
                truncate_chars(prompt, 18)
            );
            state
                .db
                .create_ai_conversation(&title, Some(primary_city.id))?
                .id
        }
    };

    // Load prior messages before appending the current user prompt so history has no duplicate
    let prior_messages = state.db.list_ai_messages(conversation_id).unwrap_or_default();
    let history_pairs: Vec<(String, String)> = prior_messages
        .iter()
        .rev()
        .take(8)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|m| (m.role.clone(), m.content.clone()))
        .collect();

    let ctx_summary_json = serde_json::to_string(&json!({
        "cityId": ctx.primary_city.id,
        "cityName": city_display_name(&ctx.primary_city),
        "intent": intent_key,
        "hasWeather": ctx.weather.is_some(),
        "fetchedAt": ctx.weather.as_ref().map(|w| w.fetched_at.clone()),
        "temperature": ctx.weather.as_ref().map(|w| w.current.temperature_2m),
        "weatherCode": ctx.weather.as_ref().map(|w| w.current.weather_code),
        "activeAlertsCount": ctx.active_alerts.len(),
        "comparisonCitiesCount": ctx.comparison_cities.len(),
        "historicalDaysCount": ctx.historical_days.len(),
        "localRecordsCount": ctx.local_records.len(),
    }))
    .ok();

    if let Some(ref ctx_json) = ctx_summary_json {
        if let Err(err) = state.db.insert_ai_context(
            Some(conversation_id),
            Some(primary_city.id),
            "copilot_snapshot",
            ctx_json,
        ) {
            warn!("Failed to persist ai_contexts snapshot: {}", err);
        }
    }

    let key_lookup = secrets::get_ai_api_key();
    let (reply_content, mode, mode_label, fallback_reason) = match key_lookup {
        Ok(Some(api_key)) => {
            match state
                .ai
                .chat_with_context(
                    &settings.ai_base_url,
                    &settings.ai_model,
                    settings.ai_temperature,
                    &api_key,
                    prompt,
                    &history_pairs,
                    &ctx,
                )
                .await
            {
                Ok(ai_reply) => (
                    ai_reply,
                    "ai_api".to_string(),
                    format!("AI 模型模式 ({})", settings.ai_model),
                    None,
                ),
                Err(err) => {
                    warn!("AI provider call failed; falling back to local rule engine: {}", err);
                    let local_reply = rule_engine::generate_local_advice(
                        prompt,
                        request.intent.as_deref(),
                        &ctx,
                    );
                    (
                        local_reply,
                        "local_rule_engine".to_string(),
                        "本地规则引擎模式（已降级）".to_string(),
                        Some(format!(
                            "AI 接口调用失败（{}），已自动降级为本地规则引擎模式",
                            err
                        )),
                    )
                }
            }
        }
        Ok(None) => {
            let local_reply =
                rule_engine::generate_local_advice(prompt, request.intent.as_deref(), &ctx);
            (
                local_reply,
                "local_rule_engine".to_string(),
                "本地规则引擎模式".to_string(),
                None,
            )
        }
        Err(err) => {
            warn!(
                "Failed to read AI API key from keyring; using local rule engine: {}",
                err
            );
            let local_reply =
                rule_engine::generate_local_advice(prompt, request.intent.as_deref(), &ctx);
            (
                local_reply,
                "local_rule_engine".to_string(),
                "本地规则引擎模式".to_string(),
                Some(format!("安全凭据读取失败（{}），已使用本地规则引擎模式", err)),
            )
        }
    };

    let latency_ms = started.elapsed().as_millis() as i64;
    let action_status = if fallback_reason.is_some() {
        "fallback"
    } else {
        "success"
    };
    let action_summary = format!(
        "{} · {}：{}",
        city_display_name(&primary_city),
        detected_intent.title(),
        truncate_chars(prompt, 48)
    );
    if let Err(err) = state.db.insert_ai_action_log(
        Some(conversation_id),
        Some(primary_city.id),
        intent_key,
        &mode,
        action_status,
        latency_ms,
        &action_summary,
    ) {
        warn!("Failed to persist ai_action_logs entry: {}", err);
    }

    let user_message = state
        .db
        .add_ai_message(conversation_id, "user", prompt, &mode, None)?;
    let assistant_message = state.db.add_ai_message(
        conversation_id,
        "assistant",
        &reply_content,
        &mode,
        ctx_summary_json.as_deref(),
    )?;

    Ok(AiAskResponse {
        conversation_id,
        user_message,
        assistant_message,
        mode,
        mode_label,
        fallback_reason,
    })
}

// ============================================================================
// Database Management Commands
// ============================================================================

#[tauri::command]
pub fn get_database_info(state: State<'_, AppState>) -> AppResult<DatabaseInfo> {
    state.db.get_database_info()
}

#[tauri::command]
pub fn backup_database(
    state: State<'_, AppState>,
    target_path: Option<String>,
) -> AppResult<String> {
    let resolved_path: PathBuf = match target_path.as_deref().map(str::trim) {
        Some(path) if !path.is_empty() => PathBuf::from(path),
        _ => {
            let base_dir = state
                .db
                .db_path()
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            let filename = format!(
                "weather-backup-{}.db",
                Local::now().format("%Y%m%d-%H%M%S")
            );
            base_dir.join("backups").join(filename)
        }
    };

    let saved = state.db.backup_to(&resolved_path)?;
    info!("Database backed up to {}", saved.display());
    Ok(saved.to_string_lossy().to_string())
}

#[tauri::command]
pub fn restore_database(
    state: State<'_, AppState>,
    source_path: String,
) -> AppResult<DatabaseInfo> {
    let trimmed = source_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("备份文件路径不能为空".to_string()));
    }

    let info = state.db.restore_from(Path::new(trimmed))?;
    if let Ok(mut guard) = state.last_fetch_guard.lock() {
        guard.clear();
    }
    if let Ok(settings) = state.db.get_settings() {
        state
            .position_locked
            .store(settings.position_locked, Ordering::SeqCst);
    }
    Ok(info)
}

#[tauri::command]
pub fn clear_weather_cache(state: State<'_, AppState>) -> AppResult<usize> {
    if let Ok(mut guard) = state.last_fetch_guard.lock() {
        guard.clear();
    }
    state.db.clear_weather_cache()
}

// ============================================================================
// External URL Command
// ============================================================================

#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> AppResult<()> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err(AppError::Validation(
            "仅允许打开 http:// 或 https:// 外部链接".to_string(),
        ));
    }

    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| AppError::ExternalService(format!("打开外部链接失败: {}", e)))?;
    Ok(())
}
