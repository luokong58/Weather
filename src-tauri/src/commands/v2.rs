use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use chrono::{Datelike, Duration, Local, NaiveDate, Timelike, Utc};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_notification::NotificationExt;
use tracing::warn;
use uuid::Uuid;

use crate::commands::{
    city_display_name, fetch_weather_bundle_for_city, is_unexpired, truncate_chars, AppState,
    WEATHER_CACHE_TYPE,
};
use crate::database::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AmbientState, AnnualWeatherReport, AutomationAction, AutomationExecution, AutomationRule,
    AutomationRuleInput, CalendarEventItem, CalendarSource, CalendarWeatherLink, ConfidenceReport,
    CopilotBriefing, DataSourceStatusRecord, IcsImportResult, LifestyleBundle,
    NewCalendarEventInput, NewCalendarSourceInput, NewTravelDestinationInput, NewTravelPlanInput,
    NewWallpaperProfileInput, TimeMachineTimelineResponse, TravelPlan, WallpaperConfigPatch,
    WallpaperProfile, WallpaperStatus, WeatherBundle, WeatherEvent,
};
use crate::services::automation_engine::{
    self, AutomationActionExecutor, AutomationEvalContext, SECURITY_REJECT_ACTION_MSG,
};
use crate::services::calendar_service::{self, ParsedIcsEvent};
use crate::services::confidence_engine;
use crate::services::event_bus::WeatherEventBus;
use crate::services::lifestyle_engine;
use crate::services::rule_engine::{self, WeatherContextSnapshot};
use crate::services::time_machine;
use crate::services::travel_planner;
use crate::services::wallpaper_manager::WallpaperManager;
use crate::services::{ai_copilot, weather_ambient};

const AMBIENT_AUTO_THEME_KEY: &str = "ambient_auto_theme";
const WALLPAPER_AUTO_SWITCH_KEY: &str = "wallpaper_auto_switch";
const WALLPAPER_LOW_POWER_KEY: &str = "wallpaper_low_power";
const WALLPAPER_RESTORE_ON_EXIT_KEY: &str = "wallpaper_restore_on_exit";
const CONFIDENCE_CACHE_TYPE: &str = "confidence_report";
const CONFIDENCE_CACHE_TTL_SECS: i64 = 900;

// ============================================================================
// Shared Internal Helpers
// ============================================================================

fn read_auto_theme_enabled(db: &Database) -> bool {
    match db.get_setting_raw(AMBIENT_AUTO_THEME_KEY).ok().flatten() {
        Some(raw) => !matches!(raw.trim().to_ascii_lowercase().as_str(), "false" | "0" | "no"),
        None => true,
    }
}

fn monitor_count_for_app(app: &AppHandle) -> usize {
    app.available_monitors()
        .map(|monitors| monitors.len().max(1))
        .unwrap_or(1)
}

fn resolve_target_city_sync(
    db: &Database,
    city_id: Option<i64>,
) -> AppResult<Option<crate::models::City>> {
    match city_id {
        Some(id) => {
            let city = db
                .get_city(id)?
                .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", id)))?;
            Ok(Some(city))
        }
        None => {
            let cities = db.list_cities()?;
            let default_city = cities
                .iter()
                .find(|c| c.is_default)
                .cloned()
                .or_else(|| cities.into_iter().next());
            Ok(default_city)
        }
    }
}

fn load_cached_weather_bundle(
    db: &Database,
    city: &crate::models::City,
) -> Option<WeatherBundle> {
    let (payload_json, _source, fetched_at, _expires_at) =
        db.get_weather_cache(city.id, WEATHER_CACHE_TYPE).ok()??;
    serde_json::from_str::<WeatherBundle>(&payload_json)
        .ok()
        .map(|mut bundle| {
            bundle.city = city.clone();
            if bundle.fetched_at.trim().is_empty() {
                bundle.fetched_at = fetched_at;
            }
            bundle
        })
}

fn extract_local_hour(bundle: &WeatherBundle) -> u32 {
    let raw = bundle.current.time.trim();
    if let Some((_, time_part)) = raw.split_once('T').or_else(|| raw.split_once(' ')) {
        if let Some(hour_str) = time_part.split(':').next() {
            if let Ok(h) = hour_str.trim().parse::<u32>() {
                if h <= 23 {
                    return h;
                }
            }
        }
    }
    Local::now().hour()
}

fn upsert_parsed_ics_events(
    db: &Database,
    source_id: i64,
    provider: &str,
    parsed_events: Vec<ParsedIcsEvent>,
    default_city_id: Option<i64>,
    weather_bundle: Option<&WeatherBundle>,
    warnings: &mut Vec<String>,
) -> (usize, usize) {
    let data_source = format!("calendar_{}", provider.trim().to_ascii_lowercase());
    let mut imported_count = 0usize;
    let mut skipped_count = 0usize;

    for ev in parsed_events {
        let input = NewCalendarEventInput {
            title: ev.title.clone(),
            description: ev.description.clone(),
            location: ev.location.clone(),
            start_at: ev.start_at.clone(),
            end_at: ev.end_at.clone(),
            timezone: Some(ev.timezone.clone()),
            all_day: Some(ev.all_day),
            city_id: default_city_id,
        };

        match db.upsert_calendar_event(source_id, &ev.external_uid, &input, &data_source) {
            Ok(event_id) => {
                imported_count += 1;
                if let Some(bundle) = weather_bundle {
                    let temp_item = CalendarEventItem {
                        id: event_id,
                        source_id,
                        source_name: String::new(),
                        provider: provider.to_string(),
                        external_uid: ev.external_uid,
                        title: ev.title,
                        description: ev.description,
                        location: ev.location,
                        start_at: ev.start_at,
                        end_at: ev.end_at,
                        timezone: ev.timezone,
                        all_day: ev.all_day,
                        city_id: default_city_id,
                        weather_link: None,
                        data_source: data_source.clone(),
                    };
                    let link = calendar_service::evaluate_event_weather(&temp_item, bundle);
                    if let Err(err) = db.upsert_calendar_weather_link(&link) {
                        warn!(
                            "Failed to upsert calendar weather link for event {}: {}",
                            event_id, err
                        );
                    }
                }
            }
            Err(err) => {
                skipped_count += 1;
                warnings.push(format!("导入日程「{}」失败：{}", ev.title, err));
            }
        }
    }

    (imported_count, skipped_count)
}

// ============================================================================
// Allowlisted Tauri Automation Action Executor
// ============================================================================

pub(crate) struct TauriAutomationExecutor {
    pub app: AppHandle,
    pub db: Arc<Database>,
    pub event_bus: Arc<WeatherEventBus>,
}

impl AutomationActionExecutor for TauriAutomationExecutor {
    fn execute_action(
        &self,
        action: &AutomationAction,
        rule: &AutomationRule,
        ctx: &AutomationEvalContext<'_>,
    ) -> AppResult<String> {
        let city_name = city_display_name(ctx.city);

        match action.kind.trim() {
            "windows_notification" => {
                let title = action
                    .title
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| format!("Weather 自动化 · {}", rule.name));
                let body = action
                    .message
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| {
                        format!(
                            "{} 当前{}，实测 {:.1}°C（体感 {:.1}°C）",
                            city_name,
                            rule_engine::wmo_weather_description(ctx.bundle.current.weather_code),
                            ctx.bundle.current.temperature_2m,
                            ctx.bundle.current.apparent_temperature
                        )
                    });

                self.app
                    .notification()
                    .builder()
                    .title(&title)
                    .body(&body)
                    .show()
                    .map_err(|err| {
                        AppError::ExternalService(format!("发送 Windows 桌面通知失败: {}", err))
                    })?;

                Ok(format!("已发送桌面通知「{}」", title))
            }
            "switch_ambient_theme" => {
                let slug = action
                    .theme_slug
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("weather-rain-slate");
                let theme = self.db.set_active_desktop_theme(slug)?;
                let _ = self.db.set_setting_raw(AMBIENT_AUTO_THEME_KEY, "false");
                self.event_bus.publish(
                    "ThemeChanged",
                    Some(ctx.city.id),
                    "automation_engine",
                    json!({
                        "slug": theme.slug,
                        "name": theme.name,
                        "ruleId": rule.id,
                        "autoThemeEnabled": false,
                    }),
                    None,
                );
                Ok(format!("已切换桌面氛围主题「{}」({})", theme.name, theme.slug))
            }
            "expand_widget" => {
                if let Some(window) = self.app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                }
                self.app
                    .emit(
                        "automation-expand-widget",
                        json!({
                            "ruleId": rule.id,
                            "ruleName": rule.name,
                            "cityId": ctx.city.id,
                            "cityName": city_name,
                        }),
                    )
                    .map_err(|err| {
                        AppError::Window(format!("发送展开浮窗事件失败: {}", err))
                    })?;
                Ok("已触发展开桌面小组件 (automation-expand-widget)".to_string())
            }
            "play_alert_sound" => {
                automation_engine::play_safe_system_beep(action.sound_kind.as_deref());
                let kind = action
                    .sound_kind
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("default");
                Ok(format!("已播放系统安全提示音 ({})", kind))
            }
            "generate_ai_summary" => {
                let started = Instant::now();
                let settings = self.db.get_settings().unwrap_or_default();
                let snapshot = WeatherContextSnapshot {
                    primary_city: ctx.city.clone(),
                    weather: Some(ctx.bundle.clone()),
                    active_alerts: ctx.active_alerts.to_vec(),
                    comparison_cities: Vec::new(),
                    historical_days: Vec::new(),
                    local_records: Vec::new(),
                    temperature_unit: settings.temperature_unit,
                    wind_speed_unit: settings.wind_speed_unit,
                };
                let prompt = action
                    .message
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("请基于当前实况与预警生成一份简明气象摘要与行动建议");
                let summary =
                    rule_engine::generate_local_advice(prompt, Some("summary"), &snapshot);
                let latency_ms = started.elapsed().as_millis() as i64;
                let excerpt = truncate_chars(&summary, 140);

                let _ = self.db.insert_ai_action_log(
                    None,
                    Some(ctx.city.id),
                    "automation_summary",
                    "local_rule_engine",
                    "success",
                    latency_ms,
                    &format!("自动化规则「{}」生成摘要：{}", rule.name, excerpt),
                );

                let _ = self.app.emit(
                    "automation-ai-summary",
                    json!({
                        "ruleId": rule.id,
                        "ruleName": rule.name,
                        "cityId": ctx.city.id,
                        "cityName": city_name,
                        "summary": summary,
                    }),
                );

                Ok(format!("已生成气象摘要：{}", truncate_chars(&excerpt, 64)))
            }
            _ => Err(AppError::Validation(SECURITY_REJECT_ACTION_MSG.to_string())),
        }
    }
}

pub(crate) fn evaluate_automation_rules_for_city(
    app: &AppHandle,
    db: &Arc<Database>,
    event_bus: &Arc<WeatherEventBus>,
    city: &crate::models::City,
    bundle: &WeatherBundle,
    event_id: Option<&str>,
) {
    let rules = match db.list_automation_rules() {
        Ok(list) => list,
        Err(err) => {
            warn!("Failed to list automation rules during evaluation: {}", err);
            return;
        }
    };

    let active_rules: Vec<AutomationRule> = rules.into_iter().filter(|r| r.enabled).collect();
    if active_rules.is_empty() {
        return;
    }

    let (active_alerts, _) = db.list_weather_alerts(city.id).unwrap_or_default();
    let (_, solar_phase) = weather_ambient::scene_and_phase_from_bundle(bundle);
    let local_hour = extract_local_hour(bundle);

    let ctx = AutomationEvalContext {
        city,
        bundle,
        active_alerts: &active_alerts,
        solar_phase,
        local_hour,
        event_id,
    };

    let executor = TauriAutomationExecutor {
        app: app.clone(),
        db: Arc::clone(db),
        event_bus: Arc::clone(event_bus),
    };

    let now = Utc::now();

    for rule in active_rules {
        let (matched, _) = automation_engine::evaluate_rule(&rule, &ctx);
        if !matched {
            continue;
        }

        let dedup_key = automation_engine::compute_dedup_key(&rule, city.id);
        let cooldown_hit = automation_engine::is_rule_in_cooldown(&rule, now)
            || db
                .has_recent_automation_dedup(rule.id, &dedup_key, rule.cooldown_minutes)
                .unwrap_or(false);

        let exec = automation_engine::execute_rule_with_retry(
            &rule,
            &ctx,
            false,
            cooldown_hit,
            &executor,
        );

        let saved = match db.insert_automation_execution(&exec) {
            Ok(row) => row,
            Err(err) => {
                warn!(
                    "Failed to persist automation execution for rule {}: {}",
                    rule.id, err
                );
                exec
            }
        };

        if saved.status == "success" || saved.status == "retried_success" {
            if let Err(err) = db.mark_automation_rule_triggered(rule.id, &saved.executed_at) {
                warn!(
                    "Failed to mark automation rule {} triggered: {}",
                    rule.id, err
                );
            }
            event_bus.publish(
                "AutomationTriggered",
                Some(city.id),
                "automation_engine",
                json!({
                    "ruleId": rule.id,
                    "ruleName": rule.name,
                    "cityId": city.id,
                    "cityName": city_display_name(city),
                    "status": saved.status,
                    "triggerSummary": saved.trigger_summary,
                    "actionsExecuted": saved.actions_executed,
                    "isTest": false,
                }),
                Some(&dedup_key),
            );
        }
    }
}

/// Reactive Event Bus handler for `"WeatherUpdated"` events:
/// synchronizes auto-ambient theme, auto-switch dynamic wallpaper, and evaluates enabled automation rules.
pub(crate) async fn handle_weather_updated_event(
    app: &AppHandle,
    db: &Arc<Database>,
    event_bus: &Arc<WeatherEventBus>,
    wallpaper: &Arc<WallpaperManager>,
    city_id: i64,
    event_id: &str,
) {
    let Some(city) = db.get_city(city_id).ok().flatten() else {
        return;
    };
    let Some(bundle) = load_cached_weather_bundle(db, &city) else {
        return;
    };

    let (scene, solar_phase) = weather_ambient::scene_and_phase_from_bundle(&bundle);

    // 1. Auto-ambient desktop theme synchronization (for default city)
    if city.is_default && read_auto_theme_enabled(db) {
        if let Ok(themes) = db.list_desktop_themes() {
            let prev_active = themes
                .iter()
                .find(|t| t.is_active)
                .map(|t| t.slug.clone());
            let low_power = db
                .get_settings()
                .map(|s| s.low_power_mode)
                .unwrap_or(false);
            let resolved =
                weather_ambient::resolve_ambient_state(themes, true, low_power, Some(&bundle));
            if prev_active.as_deref() != Some(resolved.active_theme.slug.as_str()) {
                let _ = db.set_active_desktop_theme(&resolved.active_theme.slug);
                let _ = app.emit("ambient-state-changed", &resolved);
                let dedup = format!("theme:{}:{}", city_id, resolved.active_theme.slug);
                event_bus.publish(
                    "ThemeChanged",
                    Some(city_id),
                    "weather_ambient",
                    json!({
                        "slug": resolved.active_theme.slug,
                        "name": resolved.active_theme.name,
                        "scene": resolved.current_scene,
                        "timePhase": resolved.current_time_phase,
                        "autoThemeEnabled": true,
                    }),
                    Some(&dedup),
                );
            }
        }
    }

    // 2. Dynamic wallpaper auto-switch synchronization (only when active, auto_switch, default city, and scene changed)
    if city.is_default {
        let monitors = monitor_count_for_app(app);
        let cur_status = wallpaper.status(Vec::new(), monitors);
        let target_key = format!("{}_{}", scene, solar_phase);
        if cur_status.active
            && cur_status.auto_switch
            && cur_status.last_scene_key.as_deref() != Some(target_key.as_str())
        {
            let profiles = db.list_wallpaper_profiles().unwrap_or_default();
            let wp = Arc::clone(wallpaper);
            let scene_owned = scene.to_string();
            let phase_owned = solar_phase.to_string();
            let switch_res = tokio::task::spawn_blocking(move || {
                wp.sync_for_weather_if_auto(&scene_owned, &phase_owned, &profiles, monitors)
            })
            .await;

            match switch_res {
                Ok(Ok(Some(updated_status))) => {
                    let dedup = format!("wallpaper:{}:{}", city_id, target_key);
                    event_bus.publish(
                        "WallpaperChanged",
                        Some(city_id),
                        "wallpaper_manager",
                        json!({
                            "active": updated_status.active,
                            "paused": updated_status.paused,
                            "sceneKey": updated_status.last_scene_key,
                            "appliedPath": updated_status.current_applied_path,
                        }),
                        Some(&dedup),
                    );
                }
                Ok(Ok(None)) => {}
                Ok(Err(err)) => {
                    warn!("Dynamic wallpaper auto-switch failed: {}", err);
                }
                Err(err) => {
                    warn!("Dynamic wallpaper auto-switch task panicked: {}", err);
                }
            }
        }
    }

    // 3. Evaluate active automation rules
    evaluate_automation_rules_for_city(app, db, event_bus, &city, &bundle, Some(event_id));
}

/// Reactive Event Bus handler for `"AlertTriggered"` events.
pub(crate) fn handle_alert_triggered_event(
    app: &AppHandle,
    db: &Arc<Database>,
    event_bus: &Arc<WeatherEventBus>,
    city_id: i64,
    event_id: &str,
) {
    let Some(city) = db.get_city(city_id).ok().flatten() else {
        return;
    };
    let Some(bundle) = load_cached_weather_bundle(db, &city) else {
        return;
    };

    evaluate_automation_rules_for_city(app, db, event_bus, &city, &bundle, Some(event_id));
}

// ============================================================================
// 1. Event Bus Diagnostics Command
// ============================================================================

#[tauri::command]
pub fn list_recent_events(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> AppResult<Vec<WeatherEvent>> {
    let clamped = limit.unwrap_or(40).clamp(1, 200);
    Ok(state.event_bus.recent_events(clamped))
}

// ============================================================================
// 2. Weather Ambient & Dynamic Wallpaper Commands
// ============================================================================

#[tauri::command]
pub async fn get_ambient_state(
    state: State<'_, AppState>,
    city_id: Option<i64>,
) -> AppResult<AmbientState> {
    let settings = state.db.get_settings().unwrap_or_default();
    let auto_theme_enabled = read_auto_theme_enabled(&state.db);
    let themes = state.db.list_desktop_themes()?;
    let target_city = resolve_target_city_sync(&state.db, city_id)?;

    let bundle = match target_city {
        Some(ref city) => {
            if let Some(cached) = load_cached_weather_bundle(&state.db, city) {
                Some(cached)
            } else {
                fetch_weather_bundle_for_city(&state, city.id, false)
                    .await
                    .ok()
            }
        }
        None => None,
    };

    let prev_active = themes
        .iter()
        .find(|t| t.is_active)
        .map(|t| t.slug.clone());

    let ambient = weather_ambient::resolve_ambient_state(
        themes,
        auto_theme_enabled,
        settings.low_power_mode,
        bundle.as_ref(),
    );

    if auto_theme_enabled && prev_active.as_deref() != Some(ambient.active_theme.slug.as_str()) {
        let _ = state
            .db
            .set_active_desktop_theme(&ambient.active_theme.slug);
    }

    Ok(ambient)
}

#[tauri::command]
pub async fn set_active_theme(
    state: State<'_, AppState>,
    slug: String,
    auto_theme_enabled: Option<bool>,
) -> AppResult<AmbientState> {
    let active = state.db.set_active_desktop_theme(&slug)?;
    let effective_auto = auto_theme_enabled.unwrap_or(false);
    state.db.set_setting_raw(
        AMBIENT_AUTO_THEME_KEY,
        if effective_auto { "true" } else { "false" },
    )?;

    let settings = state.db.get_settings().unwrap_or_default();
    let themes = state.db.list_desktop_themes()?;
    let target_city = resolve_target_city_sync(&state.db, None)?;
    let bundle = target_city
        .as_ref()
        .and_then(|city| load_cached_weather_bundle(&state.db, city));

    let ambient = weather_ambient::resolve_ambient_state(
        themes,
        effective_auto,
        settings.low_power_mode,
        bundle.as_ref(),
    );

    state.event_bus.publish(
        "ThemeChanged",
        target_city.as_ref().map(|c| c.id),
        "weather_ambient",
        json!({
            "slug": active.slug,
            "name": active.name,
            "autoThemeEnabled": effective_auto,
        }),
        None,
    );

    Ok(ambient)
}

#[tauri::command]
pub async fn set_auto_theme_enabled(
    state: State<'_, AppState>,
    enabled: bool,
    city_id: Option<i64>,
) -> AppResult<AmbientState> {
    state.db.set_setting_raw(
        AMBIENT_AUTO_THEME_KEY,
        if enabled { "true" } else { "false" },
    )?;

    let settings = state.db.get_settings().unwrap_or_default();
    let themes = state.db.list_desktop_themes()?;
    let target_city = resolve_target_city_sync(&state.db, city_id)?;
    let bundle = match target_city {
        Some(ref city) => {
            if let Some(cached) = load_cached_weather_bundle(&state.db, city) {
                Some(cached)
            } else {
                fetch_weather_bundle_for_city(&state, city.id, false)
                    .await
                    .ok()
            }
        }
        None => None,
    };

    let ambient = weather_ambient::resolve_ambient_state(
        themes,
        enabled,
        settings.low_power_mode,
        bundle.as_ref(),
    );

    if enabled {
        let _ = state
            .db
            .set_active_desktop_theme(&ambient.active_theme.slug);
    }

    state.event_bus.publish(
        "ThemeChanged",
        target_city.as_ref().map(|c| c.id),
        "weather_ambient",
        json!({
            "slug": ambient.active_theme.slug,
            "name": ambient.active_theme.name,
            "autoThemeEnabled": enabled,
        }),
        None,
    );

    Ok(ambient)
}

#[tauri::command]
pub fn get_wallpaper_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<WallpaperStatus> {
    let profiles = state.db.list_wallpaper_profiles()?;
    let monitors = monitor_count_for_app(&app);
    Ok(state.wallpaper.status(profiles, monitors))
}

#[tauri::command]
pub async fn apply_dynamic_wallpaper(
    app: AppHandle,
    state: State<'_, AppState>,
    city_id: Option<i64>,
    profile_id: Option<i64>,
) -> AppResult<WallpaperStatus> {
    let target_city = resolve_target_city_sync(&state.db, city_id)?;
    let bundle = match target_city {
        Some(ref city) => {
            if let Some(cached) = load_cached_weather_bundle(&state.db, city) {
                Some(cached)
            } else {
                fetch_weather_bundle_for_city(&state, city.id, false)
                    .await
                    .ok()
            }
        }
        None => None,
    };

    let (scene, phase) = match bundle.as_ref() {
        Some(b) => weather_ambient::scene_and_phase_from_bundle(b),
        None => ("clear", "day"),
    };

    let profiles = state.db.list_wallpaper_profiles()?;
    let monitors = monitor_count_for_app(&app);
    let wp = Arc::clone(&state.wallpaper);
    let scene_owned = scene.to_string();
    let phase_owned = phase.to_string();

    let status = tokio::task::spawn_blocking(move || {
        wp.apply_for_scene(&scene_owned, &phase_owned, &profiles, profile_id, monitors)
    })
    .await
    .map_err(|err| AppError::ExternalService(format!("壁纸渲染任务执行失败: {}", err)))??;

    state.event_bus.publish(
        "WallpaperChanged",
        target_city.as_ref().map(|c| c.id),
        "wallpaper_manager",
        json!({
            "active": status.active,
            "paused": status.paused,
            "sceneKey": status.last_scene_key,
            "profileId": status.active_profile_id,
            "appliedPath": status.current_applied_path,
        }),
        None,
    );

    Ok(status)
}

#[tauri::command]
pub async fn pause_dynamic_wallpaper(
    app: AppHandle,
    state: State<'_, AppState>,
    paused: bool,
) -> AppResult<WallpaperStatus> {
    let profiles = state.db.list_wallpaper_profiles()?;
    let monitors = monitor_count_for_app(&app);
    let wp = Arc::clone(&state.wallpaper);

    let status = tokio::task::spawn_blocking(move || wp.set_paused(paused, profiles, monitors))
        .await
        .map_err(|err| AppError::ExternalService(format!("壁纸暂停/恢复操作失败: {}", err)))??;

    state.event_bus.publish(
        "WallpaperChanged",
        None,
        "wallpaper_manager",
        json!({
            "active": status.active,
            "paused": status.paused,
            "sceneKey": status.last_scene_key,
        }),
        None,
    );

    Ok(status)
}

#[tauri::command]
pub async fn restore_original_wallpaper(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<WallpaperStatus> {
    let profiles = state.db.list_wallpaper_profiles()?;
    let monitors = monitor_count_for_app(&app);
    let wp = Arc::clone(&state.wallpaper);

    let status = tokio::task::spawn_blocking(move || wp.restore_original(profiles, monitors))
        .await
        .map_err(|err| AppError::ExternalService(format!("恢复原始壁纸任务失败: {}", err)))??;

    state.event_bus.publish(
        "WallpaperChanged",
        None,
        "wallpaper_manager",
        json!({
            "active": status.active,
            "restored": true,
        }),
        None,
    );

    Ok(status)
}

#[tauri::command]
pub fn update_wallpaper_config(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: WallpaperConfigPatch,
) -> AppResult<WallpaperStatus> {
    if let Some(auto_switch) = patch.auto_switch {
        let _ = state.db.set_setting_raw(
            WALLPAPER_AUTO_SWITCH_KEY,
            if auto_switch { "true" } else { "false" },
        );
    }
    if let Some(low_power) = patch.low_power {
        let _ = state.db.set_setting_raw(
            WALLPAPER_LOW_POWER_KEY,
            if low_power { "true" } else { "false" },
        );
    }
    if let Some(restore_on_exit) = patch.restore_on_exit {
        let _ = state.db.set_setting_raw(
            WALLPAPER_RESTORE_ON_EXIT_KEY,
            if restore_on_exit { "true" } else { "false" },
        );
    }

    let profiles = state.db.list_wallpaper_profiles()?;
    let monitors = monitor_count_for_app(&app);
    Ok(state.wallpaper.update_config(&patch, profiles, monitors))
}

#[tauri::command]
pub fn add_wallpaper_profile(
    state: State<'_, AppState>,
    input: NewWallpaperProfileInput,
) -> AppResult<WallpaperProfile> {
    state.db.add_wallpaper_profile(&input)
}

#[tauri::command]
pub fn delete_wallpaper_profile(state: State<'_, AppState>, profile_id: i64) -> AppResult<()> {
    state.db.delete_wallpaper_profile(profile_id)
}

// ============================================================================
// 3. Weather Lifestyle Engine Command
// ============================================================================

#[tauri::command]
pub async fn get_lifestyle_recommendations(
    state: State<'_, AppState>,
    city_id: i64,
    with_ai_explanation: Option<bool>,
) -> AppResult<LifestyleBundle> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;
    let settings = state.db.get_settings().unwrap_or_default();
    let bundle = fetch_weather_bundle_for_city(&state, city_id, false).await?;

    let mut recs = lifestyle_engine::compute_lifestyle_recommendations(
        &city,
        &bundle,
        &settings.temperature_unit,
        &settings.wind_speed_unit,
    );

    let ai_mode = if with_ai_explanation.unwrap_or(false) {
        lifestyle_engine::enrich_with_ai_if_requested(&state.ai, &settings, &city, &bundle, &mut recs)
            .await
    } else {
        lifestyle_engine::AI_MODE_LOCAL.to_string()
    };

    let saved = state.db.upsert_lifestyle_recommendations(city_id, &recs)?;
    let computed_at = saved
        .first()
        .map(|r| r.computed_at.clone())
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    Ok(LifestyleBundle {
        city_id,
        city_name: city_display_name(&city),
        recommendations: saved,
        ai_mode,
        computed_at,
    })
}

// ============================================================================
// 4. AI Copilot Workspace Command
// ============================================================================

#[tauri::command]
pub async fn get_copilot_briefing(
    state: State<'_, AppState>,
    city_id: i64,
) -> AppResult<CopilotBriefing> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;
    let settings = state.db.get_settings().unwrap_or_default();

    let bundle = fetch_weather_bundle_for_city(&state, city_id, false)
        .await
        .ok();
    let (active_alerts, _) = state.db.list_weather_alerts(city_id).unwrap_or_default();

    let today_str = Local::now().date_naive().format("%Y-%m-%d").to_string();
    let mut today_events: Vec<CalendarEventItem> = state
        .db
        .list_calendar_events_in_range(&today_str, &today_str)
        .unwrap_or_default()
        .into_iter()
        .filter(|ev| ev.city_id.is_none() || ev.city_id == Some(city_id))
        .collect();

    if let Some(ref b) = bundle {
        for ev in &mut today_events {
            if ev.weather_link.is_none() {
                let link = calendar_service::evaluate_event_weather(ev, b);
                let _ = state.db.upsert_calendar_weather_link(&link);
                ev.weather_link = Some(link);
            }
        }
    }

    let mut lifestyle = state
        .db
        .list_lifestyle_recommendations(city_id)
        .unwrap_or_default();
    if lifestyle.is_empty() {
        if let Some(ref b) = bundle {
            let computed = lifestyle_engine::compute_lifestyle_recommendations(
                &city,
                b,
                &settings.temperature_unit,
                &settings.wind_speed_unit,
            );
            lifestyle = state
                .db
                .upsert_lifestyle_recommendations(city_id, &computed)
                .unwrap_or(computed);
        }
    }

    let recent_logs = state.db.list_ai_action_logs(15).unwrap_or_default();

    Ok(ai_copilot::build_copilot_briefing(
        &city,
        bundle.as_ref(),
        &active_alerts,
        &today_events,
        &lifestyle,
        recent_logs,
    ))
}

// ============================================================================
// 5. Weather Time Machine & Annual Wrapped Commands
// ============================================================================

#[tauri::command]
pub async fn get_time_machine_timeline(
    state: State<'_, AppState>,
    city_id: i64,
    start_date: String,
    end_date: String,
) -> AppResult<TimeMachineTimelineResponse> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;

    let start = NaiveDate::parse_from_str(start_date.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::Validation("开始日期格式无效，请使用 YYYY-MM-DD".to_string()))?;
    let end = NaiveDate::parse_from_str(end_date.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::Validation("结束日期格式无效，请使用 YYYY-MM-DD".to_string()))?;

    if start > end {
        return Err(AppError::Validation("开始日期不能晚于结束日期".to_string()));
    }

    let start_str = start.format("%Y-%m-%d").to_string();
    let end_str = end.format("%Y-%m-%d").to_string();

    let local_records = state.db.list_weather_records(city_id, &start_str, &end_str)?;
    let forecast_runs = state
        .db
        .list_forecast_runs_for_city(city_id, &start_str, &end_str)?;
    let mut historical_days = state.db.list_weather_history(city_id, &start_str, &end_str)?;

    let archive_cutoff = Local::now().date_naive() - Duration::days(2);
    let expected_end = end.min(archive_cutoff);
    let expected_days = if expected_end >= start {
        (expected_end - start).num_days() + 1
    } else {
        0
    };

    if expected_days > 0 && (historical_days.len() as i64) < expected_days {
        let fetch_end_str = expected_end.format("%Y-%m-%d").to_string();
        let started = Instant::now();
        match state
            .open_meteo
            .fetch_historical(city.latitude, city.longitude, &start_str, &fetch_end_str)
            .await
        {
            Ok(days) => {
                let now = Utc::now().to_rfc3339();
                let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                    source_id: "open_meteo_archive".to_string(),
                    display_name: "Open-Meteo 历史再分析 (ERA5)".to_string(),
                    model_version: "ERA5 / Open-Meteo Archive".to_string(),
                    status: "healthy".to_string(),
                    last_success_at: Some(now.clone()),
                    last_attempt_at: Some(now.clone()),
                    latency_ms: Some(started.elapsed().as_millis() as i64),
                    data_delay_seconds: Some(172_800),
                    last_error: None,
                    updated_at: now,
                });
                if !days.is_empty() {
                    if let Err(err) = state.db.upsert_weather_history(city_id, &days) {
                        warn!(
                            "Failed to cache historical weather for city {}: {}",
                            city_id, err
                        );
                    }
                }
                historical_days = state
                    .db
                    .list_weather_history(city_id, &start_str, &end_str)
                    .unwrap_or(days);
            }
            Err(err) => {
                let now = Utc::now().to_rfc3339();
                let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                    source_id: "open_meteo_archive".to_string(),
                    display_name: "Open-Meteo 历史再分析 (ERA5)".to_string(),
                    model_version: "ERA5 / Open-Meteo Archive".to_string(),
                    status: "degraded".to_string(),
                    last_success_at: None,
                    last_attempt_at: Some(now.clone()),
                    latency_ms: Some(started.elapsed().as_millis() as i64),
                    data_delay_seconds: Some(172_800),
                    last_error: Some(err.to_string()),
                    updated_at: now,
                });
                warn!(
                    "Time machine historical fetch failed for city {}: {}",
                    city_id, err
                );
                if historical_days.is_empty()
                    && forecast_runs.is_empty()
                    && local_records.is_empty()
                {
                    return Err(err);
                }
            }
        }
    }

    let response = time_machine::build_timeline_response(
        city_id,
        &start_str,
        &end_str,
        &historical_days,
        forecast_runs,
        &local_records,
    );

    let _ = state
        .db
        .upsert_timeline_snapshots(&response.reanalysis_snapshots);
    let _ = state
        .db
        .upsert_timeline_snapshots(&response.local_record_snapshots);

    Ok(response)
}

#[tauri::command]
pub async fn get_annual_weather_report(
    state: State<'_, AppState>,
    city_id: i64,
    year: i32,
    force_refresh: Option<bool>,
) -> AppResult<AnnualWeatherReport> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;

    let (start_str, end_str) = time_machine::resolve_annual_date_bounds(year)?;
    let force = force_refresh.unwrap_or(false);
    let current_year = Local::now().date_naive().year();

    if !force {
        if let Some(cached) = state.db.get_annual_weather_report(city_id, year)? {
            let is_complete_past_year = year < current_year && cached.days_analyzed >= 360;
            let is_fresh_current_year = year == current_year
                && chrono::DateTime::parse_from_rfc3339(&cached.generated_at)
                    .map(|dt| {
                        Utc::now().signed_duration_since(dt.with_timezone(&Utc))
                            < Duration::hours(24)
                    })
                    .unwrap_or(false);
            if is_complete_past_year || is_fresh_current_year {
                return Ok(cached);
            }
        }
    }

    let start_naive = NaiveDate::parse_from_str(&start_str, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("年度开始日期解析失败".to_string()))?;
    let end_naive = NaiveDate::parse_from_str(&end_str, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("年度结束日期解析失败".to_string()))?;
    let expected_days = (end_naive - start_naive).num_days() + 1;

    let mut days = state.db.list_weather_history(city_id, &start_str, &end_str)?;
    if force || (days.len() as i64) < (expected_days - 2).max(1) {
        match state
            .open_meteo
            .fetch_historical(city.latitude, city.longitude, &start_str, &end_str)
            .await
        {
            Ok(fetched) => {
                if !fetched.is_empty() {
                    let _ = state.db.upsert_weather_history(city_id, &fetched);
                }
                days = state
                    .db
                    .list_weather_history(city_id, &start_str, &end_str)
                    .unwrap_or(fetched);
            }
            Err(err) => {
                if days.is_empty() {
                    return Err(err);
                }
                warn!(
                    "Annual archive refresh failed for city {} year {}; using cached days: {}",
                    city_id, year, err
                );
            }
        }
    }

    let report = time_machine::compute_annual_report(&city, year, &days)?;
    if let Err(err) = state.db.upsert_annual_weather_report(&report) {
        warn!(
            "Failed to persist annual weather report for city {} year {}: {}",
            city_id, year, err
        );
    }

    Ok(report)
}

// ============================================================================
// 6. Weather Calendar & Read-Only Connectors Commands
// ============================================================================

#[tauri::command]
pub fn list_calendar_sources(state: State<'_, AppState>) -> AppResult<Vec<CalendarSource>> {
    state.db.list_calendar_sources()
}

#[tauri::command]
pub fn add_calendar_source(
    state: State<'_, AppState>,
    input: NewCalendarSourceInput,
) -> AppResult<CalendarSource> {
    let provider = input.provider.trim().to_ascii_lowercase();
    if provider != "local"
        && input
            .source_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some()
    {
        calendar_service::validate_source_url(&provider, input.source_url.as_deref())?;
    }
    state.db.add_calendar_source(&input)
}

#[tauri::command]
pub async fn sync_calendar_source(
    state: State<'_, AppState>,
    source_id: i64,
    default_city_id: Option<i64>,
) -> AppResult<IcsImportResult> {
    let source = state
        .db
        .get_calendar_source(source_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到日历源 ID: {}", source_id)))?;

    let ics_text = match state.calendar.fetch_remote_ics(&source).await {
        Ok(text) => text,
        Err(err) => {
            if !source.auth_status.eq_ignore_ascii_case("revoked")
                && !source.provider.eq_ignore_ascii_case("local")
            {
                let _ = state.db.update_calendar_source_status(
                    source_id,
                    "error",
                    None,
                    Some(&err.to_string()),
                    false,
                );
            }
            return Err(err);
        }
    };

    let (parsed_events, mut warnings) = match calendar_service::parse_ics(&ics_text) {
        Ok(res) => res,
        Err(err) => {
            let _ = state.db.update_calendar_source_status(
                source_id,
                "error",
                None,
                Some(&err.to_string()),
                false,
            );
            return Err(err);
        }
    };

    let target_city = resolve_target_city_sync(&state.db, default_city_id)?;
    let resolved_city_id = target_city.as_ref().map(|c| c.id);
    let weather_bundle = match resolved_city_id {
        Some(cid) => fetch_weather_bundle_for_city(&state, cid, false).await.ok(),
        None => None,
    };

    let (imported_count, skipped_count) = upsert_parsed_ics_events(
        &state.db,
        source_id,
        &source.provider,
        parsed_events,
        resolved_city_id,
        weather_bundle.as_ref(),
        &mut warnings,
    );

    let now = Utc::now().to_rfc3339();
    let _ = state.db.update_calendar_source_status(
        source_id,
        "connected",
        Some(&now),
        None,
        false,
    );

    state.event_bus.publish(
        "CalendarSynced",
        resolved_city_id,
        "calendar_service",
        json!({
            "sourceId": source_id,
            "sourceName": source.name,
            "importedCount": imported_count,
            "skippedCount": skipped_count,
        }),
        None,
    );

    Ok(IcsImportResult {
        source_id,
        imported_count,
        skipped_count,
        warnings,
    })
}

#[tauri::command]
pub fn revoke_calendar_source(
    state: State<'_, AppState>,
    source_id: i64,
) -> AppResult<CalendarSource> {
    state.db.update_calendar_source_status(
        source_id,
        "revoked",
        None,
        Some("用户已撤销该外部日历源的只读访问授权"),
        true,
    )
}

#[tauri::command]
pub fn delete_calendar_source(state: State<'_, AppState>, source_id: i64) -> AppResult<()> {
    state.db.delete_calendar_source(source_id)
}

#[tauri::command]
pub async fn import_ics_content(
    state: State<'_, AppState>,
    source_name: String,
    ics_text: String,
    default_city_id: Option<i64>,
) -> AppResult<IcsImportResult> {
    let (parsed_events, mut warnings) = calendar_service::parse_ics(&ics_text)?;

    let clean_name = {
        let trimmed = source_name.trim();
        if trimmed.is_empty() {
            "导入的 ICS 日历".to_string()
        } else {
            trimmed.to_string()
        }
    };

    let existing_sources = state.db.list_calendar_sources()?;
    let source = if let Some(found) = existing_sources.into_iter().find(|s| {
        s.provider.eq_ignore_ascii_case("ics")
            && s.source_url.is_none()
            && s.name.eq_ignore_ascii_case(&clean_name)
    }) {
        found
    } else {
        state.db.add_calendar_source(&NewCalendarSourceInput {
            name: clean_name.clone(),
            provider: "ics".to_string(),
            source_url: None,
        })?
    };

    let target_city = resolve_target_city_sync(&state.db, default_city_id)?;
    let resolved_city_id = target_city.as_ref().map(|c| c.id);
    let weather_bundle = match resolved_city_id {
        Some(cid) => fetch_weather_bundle_for_city(&state, cid, false).await.ok(),
        None => None,
    };

    let (imported_count, skipped_count) = upsert_parsed_ics_events(
        &state.db,
        source.id,
        "ics",
        parsed_events,
        resolved_city_id,
        weather_bundle.as_ref(),
        &mut warnings,
    );

    let now = Utc::now().to_rfc3339();
    let _ = state.db.update_calendar_source_status(
        source.id,
        "connected",
        Some(&now),
        None,
        false,
    );

    state.event_bus.publish(
        "CalendarSynced",
        resolved_city_id,
        "calendar_service",
        json!({
            "sourceId": source.id,
            "sourceName": clean_name,
            "importedCount": imported_count,
            "skippedCount": skipped_count,
        }),
        None,
    );

    Ok(IcsImportResult {
        source_id: source.id,
        imported_count,
        skipped_count,
        warnings,
    })
}

#[tauri::command]
pub async fn list_calendar_events(
    state: State<'_, AppState>,
    start_date: String,
    end_date: String,
    city_id: Option<i64>,
) -> AppResult<Vec<CalendarEventItem>> {
    let mut events = state
        .db
        .list_calendar_events_in_range(&start_date, &end_date)?;

    let fallback_city_id = match city_id {
        Some(id) => Some(id),
        None => resolve_target_city_sync(&state.db, None)?.map(|c| c.id),
    };

    let mut bundles: HashMap<i64, WeatherBundle> = HashMap::new();
    for ev in &mut events {
        let Some(eval_city_id) = ev.city_id.or(fallback_city_id) else {
            continue;
        };
        if let std::collections::hash_map::Entry::Vacant(entry) = bundles.entry(eval_city_id) {
            if let Ok(bundle) = fetch_weather_bundle_for_city(&state, eval_city_id, false).await {
                entry.insert(bundle);
            }
        }
        if let Some(bundle) = bundles.get(&eval_city_id) {
            let link: CalendarWeatherLink = calendar_service::evaluate_event_weather(ev, bundle);
            let _ = state.db.upsert_calendar_weather_link(&link);
            ev.weather_link = Some(link);
        }
    }

    Ok(events)
}

#[tauri::command]
pub async fn add_calendar_event(
    state: State<'_, AppState>,
    input: NewCalendarEventInput,
) -> AppResult<CalendarEventItem> {
    let source = state.db.get_or_create_local_calendar_source()?;
    let external_uid = format!("local-{}", Uuid::new_v4());
    let event_id =
        state
            .db
            .upsert_calendar_event(source.id, &external_uid, &input, "calendar_service")?;

    let mut item = CalendarEventItem {
        id: event_id,
        source_id: source.id,
        source_name: source.name,
        provider: source.provider,
        external_uid,
        title: input.title.trim().to_string(),
        description: input.description,
        location: input.location,
        start_at: input.start_at.trim().to_string(),
        end_at: input.end_at.trim().to_string(),
        timezone: input
            .timezone
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("UTC")
            .to_string(),
        all_day: input.all_day.unwrap_or(false),
        city_id: input.city_id,
        weather_link: None,
        data_source: "calendar_service".to_string(),
    };

    let target_city_id = match item.city_id {
        Some(id) => Some(id),
        None => resolve_target_city_sync(&state.db, None)?.map(|c| c.id),
    };

    if let Some(cid) = target_city_id {
        if let Ok(bundle) = fetch_weather_bundle_for_city(&state, cid, false).await {
            let link = calendar_service::evaluate_event_weather(&item, &bundle);
            let _ = state.db.upsert_calendar_weather_link(&link);
            item.weather_link = Some(link);
        }
    }

    Ok(item)
}

#[tauri::command]
pub fn delete_calendar_event(state: State<'_, AppState>, event_id: i64) -> AppResult<()> {
    state.db.delete_calendar_event(event_id)
}

// ============================================================================
// 7. Weather Confidence Center Command
// ============================================================================

#[tauri::command]
pub async fn get_confidence_report(
    state: State<'_, AppState>,
    city_id: i64,
    force_refresh: Option<bool>,
) -> AppResult<ConfidenceReport> {
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;
    let force = force_refresh.unwrap_or(false);

    let cached_entry = state.db.get_weather_cache(city_id, CONFIDENCE_CACHE_TYPE)?;
    let (cached_report, cache_fresh) = match cached_entry {
        Some((payload_json, _source, _fetched_at, expires_at)) => (
            serde_json::from_str::<ConfidenceReport>(&payload_json).ok(),
            is_unexpired(&expires_at),
        ),
        None => (None, false),
    };

    if !force && cache_fresh {
        if let Some(mut cached) = cached_report {
            cached.data_sources = state
                .db
                .list_data_source_statuses()
                .unwrap_or(cached.data_sources);
            return Ok(cached);
        }
    }

    let (multi_res, ensemble_res) = tokio::join!(
        state
            .confidence
            .fetch_multi_model_comparison(city.latitude, city.longitude),
        state
            .confidence
            .fetch_ensemble_spread(city.latitude, city.longitude)
    );

    let now = Utc::now().to_rfc3339();
    let mut live_succeeded = false;

    let model_comparison = match multi_res {
        Ok((points, latency_ms)) => {
            live_succeeded = true;
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: "open_meteo_multi_model".to_string(),
                display_name: "多模型融合对比 (ECMWF / GFS / ICON)".to_string(),
                model_version: "ecmwf_ifs025 + gfs_seamless + icon_seamless".to_string(),
                status: "healthy".to_string(),
                last_success_at: Some(now.clone()),
                last_attempt_at: Some(now.clone()),
                latency_ms: Some(latency_ms),
                data_delay_seconds: Some(0),
                last_error: None,
                updated_at: now.clone(),
            });
            points
        }
        Err(err) => {
            warn!(
                "Multi-model comparison fetch failed for city {}: {}",
                city_id, err
            );
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: "open_meteo_multi_model".to_string(),
                display_name: "多模型融合对比 (ECMWF / GFS / ICON)".to_string(),
                model_version: "ecmwf_ifs025 + gfs_seamless + icon_seamless".to_string(),
                status: "degraded".to_string(),
                last_success_at: None,
                last_attempt_at: Some(now.clone()),
                latency_ms: None,
                data_delay_seconds: None,
                last_error: Some(err.to_string()),
                updated_at: now.clone(),
            });
            cached_report
                .as_ref()
                .map(|c| c.model_comparison.clone())
                .unwrap_or_default()
        }
    };

    let (ensemble_spread, ensemble_member_count) = match ensemble_res {
        Ok((points, member_count, latency_ms)) => {
            live_succeeded = true;
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: "open_meteo_ensemble".to_string(),
                display_name: "集合预报离散度 (DWD ICON Ensemble)".to_string(),
                model_version: format!("icon_seamless ({} 成员)", member_count),
                status: "healthy".to_string(),
                last_success_at: Some(now.clone()),
                last_attempt_at: Some(now.clone()),
                latency_ms: Some(latency_ms),
                data_delay_seconds: Some(0),
                last_error: None,
                updated_at: now.clone(),
            });
            (points, member_count)
        }
        Err(err) => {
            warn!(
                "Ensemble spread fetch failed for city {}: {}",
                city_id, err
            );
            let _ = state.db.upsert_data_source_status(&DataSourceStatusRecord {
                source_id: "open_meteo_ensemble".to_string(),
                display_name: "集合预报离散度 (DWD ICON Ensemble)".to_string(),
                model_version: "icon_seamless".to_string(),
                status: "degraded".to_string(),
                last_success_at: None,
                last_attempt_at: Some(now.clone()),
                latency_ms: None,
                data_delay_seconds: None,
                last_error: Some(err.to_string()),
                updated_at: now.clone(),
            });
            cached_report
                .as_ref()
                .map(|c| (c.ensemble_spread.clone(), c.ensemble_member_count))
                .unwrap_or_else(|| (Vec::new(), 0))
        }
    };

    // Verify archived historical forecast runs against real observed reanalysis data
    let today = Local::now().date_naive();
    let today_str = today.format("%Y-%m-%d").to_string();
    let unverified_runs = state
        .db
        .list_unverified_forecast_runs(city_id, &today_str)
        .unwrap_or_default();

    if !unverified_runs.is_empty() {
        let archive_cutoff = today - Duration::days(2);
        let eligible_dates: Vec<NaiveDate> = unverified_runs
            .iter()
            .filter_map(|(_, _, target_date, _, _, _)| {
                NaiveDate::parse_from_str(target_date.trim(), "%Y-%m-%d").ok()
            })
            .filter(|d| *d <= archive_cutoff)
            .collect();

        if let (Some(&min_d), Some(&max_d)) =
            (eligible_dates.iter().min(), eligible_dates.iter().max())
        {
            let min_str = min_d.format("%Y-%m-%d").to_string();
            let max_str = max_d.format("%Y-%m-%d").to_string();
            let mut observed_days = state
                .db
                .list_weather_history(city_id, &min_str, &max_str)
                .unwrap_or_default();

            let expected = (max_d - min_d).num_days() + 1;
            if (observed_days.len() as i64) < expected {
                if let Ok(fetched) = state
                    .open_meteo
                    .fetch_historical(city.latitude, city.longitude, &min_str, &max_str)
                    .await
                {
                    if !fetched.is_empty() {
                        let _ = state.db.upsert_weather_history(city_id, &fetched);
                        observed_days = state
                            .db
                            .list_weather_history(city_id, &min_str, &max_str)
                            .unwrap_or(fetched);
                    }
                }
            }

            let verif_records = confidence_engine::verify_forecasts_against_observations(
                city_id,
                &unverified_runs,
                &observed_days,
            );
            for rec in &verif_records {
                if let Err(err) = state.db.upsert_forecast_verification(rec) {
                    warn!(
                        "Failed to store forecast verification for city {} on {}: {}",
                        city_id, rec.target_date, err
                    );
                }
            }
        }
    }

    let data_sources = state.db.list_data_source_statuses().unwrap_or_default();
    let verifications = state
        .db
        .list_forecast_verifications(city_id, 60)
        .unwrap_or_default();

    let report = confidence_engine::assemble_confidence_report(
        &city,
        data_sources,
        model_comparison,
        ensemble_spread,
        ensemble_member_count,
        verifications,
    );

    if live_succeeded {
        if let Ok(payload_json) = serde_json::to_string(&report) {
            let _ = state.db.upsert_weather_cache(
                city_id,
                CONFIDENCE_CACHE_TYPE,
                &payload_json,
                "confidence_engine",
                CONFIDENCE_CACHE_TTL_SECS,
            );
        }
    }

    Ok(report)
}

// ============================================================================
// 8. Weather Automation Engine Commands
// ============================================================================

#[tauri::command]
pub fn list_automation_rules(state: State<'_, AppState>) -> AppResult<Vec<AutomationRule>> {
    state.db.list_automation_rules()
}

#[tauri::command]
pub fn save_automation_rule(
    state: State<'_, AppState>,
    input: AutomationRuleInput,
) -> AppResult<AutomationRule> {
    automation_engine::validate_rule_input(&input)?;
    state.db.save_automation_rule(&input)
}

#[tauri::command]
pub fn toggle_automation_rule(
    state: State<'_, AppState>,
    rule_id: i64,
    enabled: bool,
) -> AppResult<AutomationRule> {
    state.db.toggle_automation_rule(rule_id, enabled)
}

#[tauri::command]
pub fn delete_automation_rule(state: State<'_, AppState>, rule_id: i64) -> AppResult<()> {
    state.db.delete_automation_rule(rule_id)
}

#[tauri::command]
pub async fn test_automation_rule(
    app: AppHandle,
    state: State<'_, AppState>,
    rule_id: i64,
    city_id: i64,
) -> AppResult<AutomationExecution> {
    let rule = state
        .db
        .get_automation_rule(rule_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到自动化规则 ID: {}", rule_id)))?;
    let city = state
        .db
        .get_city(city_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到城市 ID: {}", city_id)))?;
    let bundle = fetch_weather_bundle_for_city(&state, city_id, false).await?;
    let (active_alerts, _) = state.db.list_weather_alerts(city_id).unwrap_or_default();
    let (_, solar_phase) = weather_ambient::scene_and_phase_from_bundle(&bundle);
    let local_hour = extract_local_hour(&bundle);

    let ctx = AutomationEvalContext {
        city: &city,
        bundle: &bundle,
        active_alerts: &active_alerts,
        solar_phase,
        local_hour,
        event_id: None,
    };

    let executor = TauriAutomationExecutor {
        app,
        db: Arc::clone(&state.db),
        event_bus: Arc::clone(&state.event_bus),
    };

    let exec = automation_engine::execute_rule_with_retry(&rule, &ctx, true, false, &executor);
    let saved = state.db.insert_automation_execution(&exec)?;

    state.event_bus.publish(
        "AutomationTriggered",
        Some(city_id),
        "automation_engine",
        json!({
            "ruleId": rule.id,
            "ruleName": rule.name,
            "cityId": city_id,
            "cityName": city_display_name(&city),
            "status": saved.status,
            "triggerSummary": saved.trigger_summary,
            "actionsExecuted": saved.actions_executed,
            "isTest": true,
        }),
        None,
    );

    Ok(saved)
}

#[tauri::command]
pub fn list_automation_executions(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> AppResult<Vec<AutomationExecution>> {
    let clamped = limit.unwrap_or(50).clamp(1, 200);
    state.db.list_automation_executions(clamped)
}

// ============================================================================
// 9. Weather Travel Planner Commands
// ============================================================================

#[tauri::command]
pub fn list_travel_plans(state: State<'_, AppState>) -> AppResult<Vec<TravelPlan>> {
    state.db.list_travel_plans()
}

#[tauri::command]
pub fn create_travel_plan(
    state: State<'_, AppState>,
    input: NewTravelPlanInput,
) -> AppResult<TravelPlan> {
    state.db.create_travel_plan(&input)
}

#[tauri::command]
pub fn delete_travel_plan(state: State<'_, AppState>, plan_id: i64) -> AppResult<()> {
    state.db.delete_travel_plan(plan_id)
}

#[tauri::command]
pub async fn add_travel_destination(
    state: State<'_, AppState>,
    input: NewTravelDestinationInput,
) -> AppResult<TravelPlan> {
    travel_planner::parse_and_cap_date_window(&input.arrival_date, &input.departure_date)?;
    let destination = state.db.add_travel_destination(&input)?;

    match travel_planner::evaluate_destination_weather(&state.open_meteo, &destination).await {
        Ok(snapshot) => {
            if let Err(err) = state.db.upsert_travel_weather_snapshot(&snapshot) {
                warn!(
                    "Failed to store travel weather snapshot for destination {}: {}",
                    destination.id, err
                );
            }
        }
        Err(err) => {
            warn!(
                "Initial travel weather evaluation failed for destination {} ({}): {}",
                destination.id, destination.city_name, err
            );
        }
    }

    state
        .db
        .get_travel_plan(input.plan_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到旅行计划 ID: {}", input.plan_id)))
}

#[tauri::command]
pub fn delete_travel_destination(
    state: State<'_, AppState>,
    destination_id: i64,
) -> AppResult<()> {
    state.db.delete_travel_destination(destination_id)
}

#[tauri::command]
pub async fn refresh_travel_plan_weather(
    state: State<'_, AppState>,
    plan_id: i64,
) -> AppResult<TravelPlan> {
    let plan = state
        .db
        .get_travel_plan(plan_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到旅行计划 ID: {}", plan_id)))?;

    let mut refreshed_any = false;
    let mut last_err: Option<AppError> = None;

    for dest in &plan.destinations {
        match travel_planner::evaluate_destination_weather(&state.open_meteo, dest).await {
            Ok(snapshot) => {
                state.db.upsert_travel_weather_snapshot(&snapshot)?;
                refreshed_any = true;
            }
            Err(err) => {
                warn!(
                    "Failed to refresh travel weather for destination {} ({}): {}",
                    dest.id, dest.city_name, err
                );
                last_err = Some(err);
            }
        }
    }

    if !plan.destinations.is_empty() && !refreshed_any {
        if let Some(err) = last_err {
            return Err(err);
        }
    }

    state
        .db
        .get_travel_plan(plan_id)?
        .ok_or_else(|| AppError::NotFound(format!("未找到旅行计划 ID: {}", plan_id)))
}
