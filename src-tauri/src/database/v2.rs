use chrono::{DateTime, Duration, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tracing::info;

use super::{now_rfc3339, Database};
use crate::error::{AppError, AppResult};
use crate::models::{
    AiActionLog, AnnualWeatherReport, AutomationAction, AutomationCondition, AutomationExecution,
    AutomationRule, AutomationRuleInput, AutomationTrigger, CalendarEventItem, CalendarSource,
    CalendarWeatherLink, DataSourceStatusRecord, DesktopTheme, ForecastVerificationRecord,
    LifestyleRecommendation, NewCalendarEventInput, NewCalendarSourceInput,
    NewTravelDestinationInput, NewTravelPlanInput, NewWallpaperProfileInput, TimelineSnapshot,
    TravelDailyPreview, TravelDestination, TravelPlan, TravelWeatherSnapshot, WallpaperProfile,
    WeatherEvent, WeatherEvidence,
};

const MAX_EVENT_LOG_ROWS: i64 = 500;

const ALLOWED_AUTOMATION_ACTIONS: &[&str] = &[
    "windows_notification",
    "switch_ambient_theme",
    "expand_widget",
    "play_alert_sound",
    "generate_ai_summary",
];

#[derive(Debug, Serialize, Deserialize)]
struct LifestyleEvidenceEnvelope {
    #[serde(default)]
    evidence: Vec<WeatherEvidence>,
    #[serde(default)]
    tips: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimelinePayloadEnvelope {
    source_label: String,
}

fn default_timeline_source_label(source_kind: &str) -> String {
    match source_kind {
        "historical_reanalysis" => "历史再分析数据 (Open-Meteo Archive)".to_string(),
        "historical_forecast" => "历史预报归档 (Open-Meteo Forecast)".to_string(),
        "local_record" => "本地运行记录".to_string(),
        other => other.to_string(),
    }
}

fn decode_lifestyle_evidence(raw: &str) -> (Vec<WeatherEvidence>, Vec<String>) {
    if let Ok(envelope) = serde_json::from_str::<LifestyleEvidenceEnvelope>(raw) {
        return (envelope.evidence, envelope.tips);
    }
    if let Ok(evidence) = serde_json::from_str::<Vec<WeatherEvidence>>(raw) {
        return (evidence, Vec::new());
    }
    (Vec::new(), Vec::new())
}

fn encode_lifestyle_evidence(
    evidence: &[WeatherEvidence],
    tips: &[String],
) -> AppResult<String> {
    let envelope = LifestyleEvidenceEnvelope {
        evidence: evidence.to_vec(),
        tips: tips.to_vec(),
    };
    Ok(serde_json::to_string(&envelope)?)
}

fn row_to_desktop_theme(row: &Row<'_>) -> rusqlite::Result<DesktopTheme> {
    Ok(DesktopTheme {
        id: row.get(0)?,
        slug: row.get(1)?,
        name: row.get(2)?,
        category: row.get(3)?,
        trigger_scene: row.get(4)?,
        time_phase: row.get(5)?,
        gradient_css: row.get(6)?,
        accent_color: row.get(7)?,
        surface_opacity: row.get(8)?,
        animation_intensity: row.get(9)?,
        is_builtin: row.get::<_, i64>(10)? != 0,
        is_active: row.get::<_, i64>(11)? != 0,
        data_source: row.get(12)?,
        created_at: row.get(13)?,
        updated_at: row.get(14)?,
    })
}

fn row_to_wallpaper_profile(row: &Row<'_>) -> rusqlite::Result<WallpaperProfile> {
    Ok(WallpaperProfile {
        id: row.get(0)?,
        name: row.get(1)?,
        mode: row.get(2)?,
        weather_scene: row.get(3)?,
        image_path: row.get(4)?,
        fit_mode: row.get(5)?,
        enabled: row.get::<_, i64>(6)? != 0,
        is_builtin: row.get::<_, i64>(7)? != 0,
        data_source: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

fn row_to_lifestyle_recommendation(row: &Row<'_>) -> rusqlite::Result<LifestyleRecommendation> {
    let evidence_raw: String = row.get(8)?;
    let (evidence, tips) = decode_lifestyle_evidence(&evidence_raw);
    Ok(LifestyleRecommendation {
        id: row.get(0)?,
        city_id: row.get(1)?,
        category: row.get(2)?,
        score: row.get(3)?,
        level: row.get(4)?,
        title: row.get(5)?,
        summary: row.get(6)?,
        tips,
        ai_explanation: row.get(7)?,
        evidence,
        data_source: row.get(9)?,
        computed_at: row.get(10)?,
    })
}

fn row_to_ai_action_log(row: &Row<'_>) -> rusqlite::Result<AiActionLog> {
    Ok(AiActionLog {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        city_id: row.get(2)?,
        intent: row.get(3)?,
        mode: row.get(4)?,
        status: row.get(5)?,
        latency_ms: row.get(6)?,
        summary: row.get(7)?,
        data_source: row.get(8)?,
        created_at: row.get(9)?,
    })
}

fn row_to_timeline_snapshot(row: &Row<'_>) -> rusqlite::Result<TimelineSnapshot> {
    let source_kind: String = row.get(3)?;
    let payload_json: Option<String> = row.get(10)?;
    let source_label = payload_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<TimelinePayloadEnvelope>(raw).ok())
        .map(|env| env.source_label)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| default_timeline_source_label(&source_kind));

    Ok(TimelineSnapshot {
        id: row.get(0)?,
        city_id: row.get(1)?,
        snapshot_date: row.get(2)?,
        source_kind,
        source_label,
        temp_max: row.get(4)?,
        temp_min: row.get(5)?,
        temp_mean: row.get(6)?,
        precipitation_sum: row.get(7)?,
        wind_speed_max: row.get(8)?,
        weather_code: row.get(9)?,
        data_source: row.get(11)?,
        recorded_at: row.get(12)?,
    })
}

fn row_to_calendar_source(row: &Row<'_>) -> rusqlite::Result<CalendarSource> {
    Ok(CalendarSource {
        id: row.get(0)?,
        name: row.get(1)?,
        provider: row.get(2)?,
        source_url: row.get(3)?,
        access_scope: row.get(4)?,
        auth_status: row.get(5)?,
        enabled: row.get::<_, i64>(6)? != 0,
        last_synced_at: row.get(7)?,
        last_error: row.get(8)?,
        data_source: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

fn row_to_calendar_event_item(row: &Row<'_>) -> rusqlite::Result<CalendarEventItem> {
    let link_event_id: Option<i64> = row.get(14)?;
    let weather_link = match link_event_id {
        Some(event_id) => Some(CalendarWeatherLink {
            event_id,
            city_id: row.get(15)?,
            risk_level: row.get(16)?,
            summary: row.get(17)?,
            temp_expected: row.get(18)?,
            precip_probability: row.get(19)?,
            wind_speed: row.get(20)?,
            weather_code: row.get(21)?,
            data_source: row.get(22)?,
            evaluated_at: row.get(23)?,
        }),
        None => None,
    };

    Ok(CalendarEventItem {
        id: row.get(0)?,
        source_id: row.get(1)?,
        source_name: row.get(2)?,
        provider: row.get(3)?,
        external_uid: row.get(4)?,
        title: row.get(5)?,
        description: row.get(6)?,
        location: row.get(7)?,
        start_at: row.get(8)?,
        end_at: row.get(9)?,
        timezone: row.get(10)?,
        all_day: row.get::<_, i64>(11)? != 0,
        city_id: row.get(12)?,
        weather_link,
        data_source: row.get(13)?,
    })
}

fn row_to_data_source_status(row: &Row<'_>) -> rusqlite::Result<DataSourceStatusRecord> {
    Ok(DataSourceStatusRecord {
        source_id: row.get(0)?,
        display_name: row.get(1)?,
        model_version: row.get(2)?,
        status: row.get(3)?,
        last_success_at: row.get(4)?,
        last_attempt_at: row.get(5)?,
        latency_ms: row.get(6)?,
        data_delay_seconds: row.get(7)?,
        last_error: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn row_to_forecast_verification(row: &Row<'_>) -> rusqlite::Result<ForecastVerificationRecord> {
    Ok(ForecastVerificationRecord {
        id: row.get(0)?,
        city_id: row.get(1)?,
        model_name: row.get(2)?,
        target_date: row.get(3)?,
        lead_days: row.get(4)?,
        predicted_temp_max: row.get(5)?,
        observed_temp_max: row.get(6)?,
        temp_max_abs_error: row.get(7)?,
        predicted_temp_min: row.get(8)?,
        observed_temp_min: row.get(9)?,
        temp_min_abs_error: row.get(10)?,
        predicted_precip_sum: row.get(11)?,
        observed_precip_sum: row.get(12)?,
        precip_abs_error: row.get(13)?,
        observation_source: row.get(14)?,
        verified_at: row.get(15)?,
    })
}

fn row_to_automation_rule(row: &Row<'_>) -> AppResult<AutomationRule> {
    let trigger_raw: String = row.get(6)?;
    let conditions_raw: String = row.get(7)?;
    let actions_raw: String = row.get(8)?;

    let trigger: AutomationTrigger = serde_json::from_str(&trigger_raw)?;
    let conditions: Vec<AutomationCondition> = serde_json::from_str(&conditions_raw)?;
    let actions: Vec<AutomationAction> = serde_json::from_str(&actions_raw)?;

    Ok(AutomationRule {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        schema_version: row.get(3)?,
        rule_version: row.get(4)?,
        enabled: row.get::<_, i64>(5)? != 0,
        trigger,
        conditions,
        actions,
        cooldown_minutes: row.get(9)?,
        max_retries: row.get(10)?,
        last_triggered_at: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

fn row_to_automation_execution(row: &Row<'_>) -> rusqlite::Result<AutomationExecution> {
    let actions_raw: String = row.get(10)?;
    let actions_executed: Vec<String> = serde_json::from_str(&actions_raw).unwrap_or_default();
    Ok(AutomationExecution {
        id: row.get(0)?,
        rule_id: row.get(1)?,
        rule_version: row.get(2)?,
        city_id: row.get(3)?,
        event_id: row.get(4)?,
        dedup_key: row.get(5)?,
        is_test: row.get::<_, i64>(6)? != 0,
        attempt: row.get(7)?,
        status: row.get(8)?,
        trigger_summary: row.get(9)?,
        actions_executed,
        error_message: row.get(11)?,
        executed_at: row.get(12)?,
    })
}

fn query_lifestyle_recommendations_on_conn(
    conn: &Connection,
    city_id: i64,
) -> AppResult<Vec<LifestyleRecommendation>> {
    let mut stmt = conn.prepare(
        "SELECT id, city_id, category, score, level, title, summary,
                ai_explanation, evidence_json, data_source, computed_at
         FROM lifestyle_recommendations
         WHERE city_id = ?1
         ORDER BY
             CASE category
                 WHEN 'clothing' THEN 1
                 WHEN 'exercise' THEN 2
                 WHEN 'commute' THEN 3
                 WHEN 'laundry' THEN 4
                 WHEN 'photography' THEN 5
                 WHEN 'outdoor' THEN 6
                 ELSE 7
             END ASC,
             id ASC",
    )?;
    let rows = stmt.query_map(params![city_id], row_to_lifestyle_recommendation)?;
    let mut out = Vec::new();
    for item in rows {
        out.push(item?);
    }
    Ok(out)
}

fn query_calendar_source_by_id(
    conn: &Connection,
    source_id: i64,
) -> AppResult<Option<CalendarSource>> {
    let row = conn
        .query_row(
            "SELECT id, name, provider, source_url, access_scope, auth_status,
                    enabled, last_synced_at, last_error, data_source, created_at, updated_at
             FROM calendar_sources
             WHERE id = ?1",
            params![source_id],
            row_to_calendar_source,
        )
        .optional()?;
    Ok(row)
}

fn query_automation_rule_by_id(
    conn: &Connection,
    rule_id: i64,
) -> AppResult<Option<AutomationRule>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, description, schema_version, rule_version, enabled,
                trigger_json, conditions_json, actions_json, cooldown_minutes,
                max_retries, last_triggered_at, created_at, updated_at
         FROM automation_rules
         WHERE id = ?1",
    )?;
    let mut rows = stmt.query(params![rule_id])?;
    if let Some(row) = rows.next()? {
        Ok(Some(row_to_automation_rule(row)?))
    } else {
        Ok(None)
    }
}

fn query_travel_destinations_for_plan(
    conn: &Connection,
    plan_id: i64,
) -> AppResult<Vec<TravelDestination>> {
    let mut stmt = conn.prepare(
        "SELECT d.id, d.plan_id, d.city_name, d.country, d.admin1,
                d.latitude, d.longitude, d.timezone, d.arrival_date, d.departure_date,
                d.sort_order, d.notes,
                s.destination_id, s.data_source, s.is_climate_estimate, s.weather_score,
                s.avg_temp_max, s.avg_temp_min, s.total_precip_mm, s.rainy_days,
                s.max_wind_kmh, s.summary, s.packing_json, s.activities_json,
                s.daily_json, s.disclaimer, s.evaluated_at
         FROM travel_destinations d
         LEFT JOIN travel_weather_snapshots s ON s.destination_id = d.id
         WHERE d.plan_id = ?1
         ORDER BY d.sort_order ASC, d.arrival_date ASC, d.id ASC",
    )?;

    let rows = stmt.query_map(params![plan_id], |row| {
        let snap_dest_id: Option<i64> = row.get(12)?;
        let weather = match snap_dest_id {
            Some(destination_id) => {
                let packing_raw: String = row.get(22)?;
                let activities_raw: String = row.get(23)?;
                let daily_raw: String = row.get(24)?;
                let packing: Vec<String> = serde_json::from_str(&packing_raw).unwrap_or_default();
                let activities: Vec<String> =
                    serde_json::from_str(&activities_raw).unwrap_or_default();
                let daily: Vec<TravelDailyPreview> =
                    serde_json::from_str(&daily_raw).unwrap_or_default();

                Some(TravelWeatherSnapshot {
                    destination_id,
                    data_source: row.get(13)?,
                    is_climate_estimate: row.get::<_, i64>(14)? != 0,
                    weather_score: row.get(15)?,
                    avg_temp_max: row.get(16)?,
                    avg_temp_min: row.get(17)?,
                    total_precip_mm: row.get(18)?,
                    rainy_days: row.get(19)?,
                    max_wind_kmh: row.get(20)?,
                    summary: row.get(21)?,
                    packing,
                    activities,
                    daily,
                    disclaimer: row.get(25)?,
                    evaluated_at: row.get(26)?,
                })
            }
            None => None,
        };

        Ok(TravelDestination {
            id: row.get(0)?,
            plan_id: row.get(1)?,
            city_name: row.get(2)?,
            country: row.get(3)?,
            admin1: row.get(4)?,
            latitude: row.get(5)?,
            longitude: row.get(6)?,
            timezone: row.get(7)?,
            arrival_date: row.get(8)?,
            departure_date: row.get(9)?,
            sort_order: row.get(10)?,
            notes: row.get(11)?,
            weather,
        })
    })?;

    let mut destinations = Vec::new();
    for item in rows {
        destinations.push(item?);
    }
    Ok(destinations)
}

pub(crate) fn seed_v2_defaults_on_conn(conn: &mut Connection) -> AppResult<()> {
    let tx = conn.transaction()?;
    let now = now_rfc3339();

    // 1. Built-in desktop_themes (6)
    let theme_count: i64 =
        tx.query_row("SELECT COUNT(1) FROM desktop_themes", [], |row| row.get(0))?;
    if theme_count == 0 {
        #[allow(clippy::type_complexity)]
        let builtin_themes: [(&str, &str, &str, &str, &str, &str, &str, f64, &str, i64); 6] = [
            (
                "weather-auto-clear",
                "晴空蔚蓝",
                "weather",
                "clear",
                "day",
                "linear-gradient(135deg, #0ea5e9 0%, #2563eb 52%, #1d4ed8 100%)",
                "#38bdf8",
                0.90,
                "normal",
                1,
            ),
            (
                "weather-sunrise-gold",
                "晨曦金辉",
                "sunrise",
                "sunrise",
                "sunrise",
                "linear-gradient(135deg, #fb923c 0%, #f59e0b 48%, #7c3aed 100%)",
                "#fbbf24",
                0.90,
                "normal",
                0,
            ),
            (
                "weather-sunset-amber",
                "落日琥珀",
                "sunset",
                "sunset",
                "sunset",
                "linear-gradient(135deg, #ea580c 0%, #db2777 52%, #312e81 100%)",
                "#fb7185",
                0.90,
                "normal",
                0,
            ),
            (
                "weather-night-indigo",
                "静谧夜蓝",
                "night",
                "night",
                "night",
                "linear-gradient(135deg, #0f172a 0%, #1e1b4b 55%, #312e81 100%)",
                "#818cf8",
                0.92,
                "low",
                0,
            ),
            (
                "weather-rain-slate",
                "烟雨青灰",
                "weather",
                "rain",
                "any",
                "linear-gradient(135deg, #1e293b 0%, #334155 50%, #0f766e 100%)",
                "#2dd4bf",
                0.92,
                "normal",
                0,
            ),
            (
                "weather-snow-frost",
                "霜雪银白",
                "weather",
                "snow",
                "any",
                "linear-gradient(135deg, #334155 0%, #64748b 50%, #cbd5e1 100%)",
                "#e0f2fe",
                0.90,
                "normal",
                0,
            ),
        ];

        let mut stmt = tx.prepare(
            "INSERT INTO desktop_themes (
                slug, name, category, trigger_scene, time_phase,
                gradient_css, accent_color, surface_opacity, animation_intensity,
                is_builtin, is_active, data_source, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, 'weather_ambient', ?11, ?12)",
        )?;
        for (slug, name, category, scene, phase, gradient, accent, opacity, anim, active) in
            builtin_themes
        {
            stmt.execute(params![
                slug, name, category, scene, phase, gradient, accent, opacity, anim, active, &now,
                &now
            ])?;
        }
        info!("Seeded 6 built-in desktop themes");
    }

    // 2. Built-in wallpaper_profiles (3)
    let wallpaper_count: i64 =
        tx.query_row("SELECT COUNT(1) FROM wallpaper_profiles", [], |row| {
            row.get(0)
        })?;
    if wallpaper_count == 0 {
        let builtin_wallpapers: [(&str, &str); 3] = [
            ("动态晴空渐变壁纸", "clear"),
            ("雨雪氛围动态壁纸", "rain"),
            ("极光夜空壁纸", "night"),
        ];
        let mut stmt = tx.prepare(
            "INSERT INTO wallpaper_profiles (
                name, mode, weather_scene, image_path, fit_mode,
                enabled, is_builtin, data_source, created_at, updated_at
            ) VALUES (?1, 'procedural_weather', ?2, NULL, 'fill', 1, 1, 'wallpaper_manager', ?3, ?4)",
        )?;
        for (name, scene) in builtin_wallpapers {
            stmt.execute(params![name, scene, &now, &now])?;
        }
        info!("Seeded 3 built-in wallpaper profiles");
    }

    // 3. Default local calendar source (1)
    let cal_source_count: i64 =
        tx.query_row("SELECT COUNT(1) FROM calendar_sources", [], |row| {
            row.get(0)
        })?;
    if cal_source_count == 0 {
        tx.execute(
            "INSERT INTO calendar_sources (
                name, provider, source_url, access_scope, auth_status,
                enabled, last_synced_at, last_error, data_source, created_at, updated_at
            ) VALUES ('本地天气日程', 'local', NULL, 'read_only', 'connected', 1, NULL, NULL, 'calendar_service', ?1, ?2)",
            params![&now, &now],
        )?;
        info!("Seeded default local calendar source");
    }

    // 4. Starter automation_rules (2, disabled by default)
    let rule_count: i64 =
        tx.query_row("SELECT COUNT(1) FROM automation_rules", [], |row| {
            row.get(0)
        })?;
    if rule_count == 0 {
        let rain_trigger = serde_json::to_string(&AutomationTrigger {
            kind: "precipitation_probability".to_string(),
            operator: "gte".to_string(),
            threshold: Some(60.0),
            value_text: None,
        })?;
        let rain_actions = serde_json::to_string(&vec![
            AutomationAction {
                kind: "windows_notification".to_string(),
                title: Some("降水概率提醒".to_string()),
                message: Some("未来降水概率较高，出行请随身携带雨具。".to_string()),
                theme_slug: None,
                sound_kind: None,
            },
            AutomationAction {
                kind: "switch_ambient_theme".to_string(),
                title: None,
                message: None,
                theme_slug: Some("weather-rain-slate".to_string()),
                sound_kind: None,
            },
        ])?;

        let heat_trigger = serde_json::to_string(&AutomationTrigger {
            kind: "temperature".to_string(),
            operator: "gte".to_string(),
            threshold: Some(35.0),
            value_text: None,
        })?;
        let heat_actions = serde_json::to_string(&vec![
            AutomationAction {
                kind: "windows_notification".to_string(),
                title: Some("高温防暑桌面提醒".to_string()),
                message: Some("当前气温已达高温预警区间，请注意防暑降温与补水。".to_string()),
                theme_slug: None,
                sound_kind: None,
            },
            AutomationAction {
                kind: "expand_widget".to_string(),
                title: None,
                message: None,
                theme_slug: None,
                sound_kind: None,
            },
        ])?;

        let empty_conditions = serde_json::to_string(&Vec::<AutomationCondition>::new())?;

        let mut stmt = tx.prepare(
            "INSERT INTO automation_rules (
                name, description, schema_version, rule_version, enabled,
                trigger_json, conditions_json, actions_json,
                cooldown_minutes, max_retries, last_triggered_at,
                data_source, created_at, updated_at
            ) VALUES (?1, ?2, '2.0', 1, 0, ?3, ?4, ?5, ?6, 1, NULL, 'automation_engine', ?7, ?8)",
        )?;
        stmt.execute(params![
            "降雨概率提醒与主题切换",
            "当降水概率达到或超过 60% 时发送桌面提醒并自动切换雨景氛围主题",
            rain_trigger,
            &empty_conditions,
            rain_actions,
            60_i32,
            &now,
            &now,
        ])?;
        stmt.execute(params![
            "高温防暑桌面提醒",
            "当实时气温达到或超过 35°C 时发送防暑通知并展开天气浮窗",
            heat_trigger,
            &empty_conditions,
            heat_actions,
            120_i32,
            &now,
            &now,
        ])?;
        info!("Seeded 2 starter automation rules (disabled by default)");
    }

    tx.commit()?;
    Ok(())
}

impl Database {
    // ============================================================
    // 1. v1.5.0 & v2.0.0 Default Seeding
    // ============================================================

    pub(crate) fn seed_v2_defaults(&self) -> AppResult<()> {
        let mut conn = self.lock_conn()?;
        seed_v2_defaults_on_conn(&mut conn)
    }

    // ============================================================
    // 2. Weather Event Bus Audit Log
    // ============================================================

    pub fn insert_weather_event_log(&self, event: &WeatherEvent) -> AppResult<()> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;

        let payload_json = serde_json::to_string(&event.payload)?;
        let occurred_at = if event.occurred_at.trim().is_empty() {
            now_rfc3339()
        } else {
            event.occurred_at.clone()
        };
        let schema_version = if event.schema_version.trim().is_empty() {
            "2.0"
        } else {
            event.schema_version.as_str()
        };

        tx.execute(
            "INSERT INTO weather_events_log (
                event_id, event_type, city_id, occurred_at, source, payload_json, schema_version
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(event_id) DO UPDATE SET
                event_type = excluded.event_type,
                city_id = excluded.city_id,
                occurred_at = excluded.occurred_at,
                source = excluded.source,
                payload_json = excluded.payload_json,
                schema_version = excluded.schema_version",
            params![
                &event.event_id,
                &event.event_type,
                event.city_id,
                &occurred_at,
                &event.source,
                &payload_json,
                schema_version,
            ],
        )?;

        tx.execute(
            "DELETE FROM weather_events_log
             WHERE event_id NOT IN (
                 SELECT event_id
                 FROM weather_events_log
                 ORDER BY occurred_at DESC, rowid DESC
                 LIMIT ?1
             )",
            params![MAX_EVENT_LOG_ROWS],
        )?;

        tx.commit()?;
        Ok(())
    }

    pub fn list_recent_weather_events(&self, limit: usize) -> AppResult<Vec<WeatherEvent>> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT event_id, event_type, city_id, occurred_at, source, payload_json, schema_version
             FROM weather_events_log
             ORDER BY occurred_at DESC, rowid DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            let payload_raw: String = row.get(5)?;
            let payload: Value = serde_json::from_str(&payload_raw).unwrap_or(Value::Null);
            Ok(WeatherEvent {
                event_id: row.get(0)?,
                event_type: row.get(1)?,
                city_id: row.get(2)?,
                occurred_at: row.get(3)?,
                source: row.get(4)?,
                payload,
                schema_version: row.get(6)?,
            })
        })?;

        let mut events = Vec::new();
        for item in rows {
            events.push(item?);
        }
        Ok(events)
    }

    // ============================================================
    // 3. Settings Raw Key-Value Helpers
    // ============================================================

    pub fn get_setting_raw(&self, key: &str) -> AppResult<Option<String>> {
        let key = key.trim();
        if key.is_empty() {
            return Ok(None);
        }
        let conn = self.lock_conn()?;
        let val = conn
            .query_row(
                "SELECT value FROM user_settings WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        Ok(val)
    }

    pub fn set_setting_raw(&self, key: &str, value: &str) -> AppResult<()> {
        let key = key.trim();
        if key.is_empty() {
            return Err(AppError::Validation("设置键名不能为空".to_string()));
        }
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        conn.execute(
            "INSERT INTO user_settings (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET
                 value = excluded.value,
                 updated_at = excluded.updated_at",
            params![key, value, &now],
        )?;
        Ok(())
    }

    // ============================================================
    // 4. Desktop Themes
    // ============================================================

    pub fn list_desktop_themes(&self) -> AppResult<Vec<DesktopTheme>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, slug, name, category, trigger_scene, time_phase,
                    gradient_css, accent_color, surface_opacity, animation_intensity,
                    is_builtin, is_active, data_source, created_at, updated_at
             FROM desktop_themes
             ORDER BY is_builtin DESC, id ASC",
        )?;
        let rows = stmt.query_map([], row_to_desktop_theme)?;
        let mut themes = Vec::new();
        for item in rows {
            themes.push(item?);
        }
        Ok(themes)
    }

    pub fn set_active_desktop_theme(&self, slug: &str) -> AppResult<DesktopTheme> {
        let slug = slug.trim();
        if slug.is_empty() {
            return Err(AppError::Validation("主题标识不能为空".to_string()));
        }

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;

        let exists: i64 = tx.query_row(
            "SELECT COUNT(1) FROM desktop_themes WHERE slug = ?1",
            params![slug],
            |row| row.get(0),
        )?;
        if exists == 0 {
            return Err(AppError::NotFound(format!("未找到桌面主题: {}", slug)));
        }

        let now = now_rfc3339();
        tx.execute("UPDATE desktop_themes SET is_active = 0 WHERE is_active = 1", [])?;
        tx.execute(
            "UPDATE desktop_themes SET is_active = 1, updated_at = ?1 WHERE slug = ?2",
            params![&now, slug],
        )?;

        let active = tx.query_row(
            "SELECT id, slug, name, category, trigger_scene, time_phase,
                    gradient_css, accent_color, surface_opacity, animation_intensity,
                    is_builtin, is_active, data_source, created_at, updated_at
             FROM desktop_themes
             WHERE slug = ?1",
            params![slug],
            row_to_desktop_theme,
        )?;

        tx.commit()?;
        Ok(active)
    }

    // ============================================================
    // 5. Wallpaper Profiles
    // ============================================================

    pub fn list_wallpaper_profiles(&self) -> AppResult<Vec<WallpaperProfile>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, name, mode, weather_scene, image_path, fit_mode,
                    enabled, is_builtin, data_source, created_at, updated_at
             FROM wallpaper_profiles
             ORDER BY is_builtin DESC, id ASC",
        )?;
        let rows = stmt.query_map([], row_to_wallpaper_profile)?;
        let mut profiles = Vec::new();
        for item in rows {
            profiles.push(item?);
        }
        Ok(profiles)
    }

    pub fn add_wallpaper_profile(
        &self,
        input: &NewWallpaperProfileInput,
    ) -> AppResult<WallpaperProfile> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation("壁纸方案名称不能为空".to_string()));
        }

        let mode = match input.mode.trim() {
            "" | "procedural_weather" => "procedural_weather",
            "custom_image" => "custom_image",
            other => {
                return Err(AppError::Validation(format!(
                    "不支持的壁纸模式: {}",
                    other
                )));
            }
        };

        let weather_scene = {
            let s = input.weather_scene.trim();
            if s.is_empty() {
                "any"
            } else {
                s
            }
        };

        let fit_mode = match input
            .fit_mode
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("fill")
        {
            m @ ("fill" | "fit" | "stretch" | "center") => m,
            other => {
                return Err(AppError::Validation(format!(
                    "不支持的壁纸适配模式: {}",
                    other
                )));
            }
        };

        let image_path = input
            .image_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        conn.execute(
            "INSERT INTO wallpaper_profiles (
                name, mode, weather_scene, image_path, fit_mode,
                enabled, is_builtin, data_source, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, 'wallpaper_manager', ?6, ?7)",
            params![name, mode, weather_scene, &image_path, fit_mode, &now, &now],
        )?;
        let id = conn.last_insert_rowid();

        let profile = conn.query_row(
            "SELECT id, name, mode, weather_scene, image_path, fit_mode,
                    enabled, is_builtin, data_source, created_at, updated_at
             FROM wallpaper_profiles
             WHERE id = ?1",
            params![id],
            row_to_wallpaper_profile,
        )?;
        Ok(profile)
    }

    pub fn delete_wallpaper_profile(&self, profile_id: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "DELETE FROM wallpaper_profiles WHERE id = ?1",
            params![profile_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到壁纸方案 ID: {}",
                profile_id
            )));
        }
        Ok(())
    }

    // ============================================================
    // 6. Lifestyle Recommendations
    // ============================================================

    pub fn upsert_lifestyle_recommendations(
        &self,
        city_id: i64,
        items: &[LifestyleRecommendation],
    ) -> AppResult<Vec<LifestyleRecommendation>> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        {
            let mut stmt = tx.prepare(
                "INSERT INTO lifestyle_recommendations (
                    city_id, category, score, level, title, summary,
                    ai_explanation, evidence_json, data_source, computed_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                ON CONFLICT(city_id, category) DO UPDATE SET
                    score = excluded.score,
                    level = excluded.level,
                    title = excluded.title,
                    summary = excluded.summary,
                    ai_explanation = excluded.ai_explanation,
                    evidence_json = excluded.evidence_json,
                    data_source = excluded.data_source,
                    computed_at = excluded.computed_at",
            )?;

            for item in items {
                let category = item.category.trim();
                if category.is_empty() {
                    continue;
                }
                let evidence_json = encode_lifestyle_evidence(&item.evidence, &item.tips)?;
                let data_source = if item.data_source.trim().is_empty() {
                    "lifestyle_rule_engine"
                } else {
                    item.data_source.trim()
                };
                let computed_at = if item.computed_at.trim().is_empty() {
                    now.as_str()
                } else {
                    item.computed_at.trim()
                };

                stmt.execute(params![
                    city_id,
                    category,
                    item.score,
                    &item.level,
                    &item.title,
                    &item.summary,
                    &item.ai_explanation,
                    &evidence_json,
                    data_source,
                    computed_at,
                ])?;
            }
        }

        let results = query_lifestyle_recommendations_on_conn(&tx, city_id)?;
        tx.commit()?;
        Ok(results)
    }

    pub fn list_lifestyle_recommendations(
        &self,
        city_id: i64,
    ) -> AppResult<Vec<LifestyleRecommendation>> {
        let conn = self.lock_conn()?;
        query_lifestyle_recommendations_on_conn(&conn, city_id)
    }

    // ============================================================
    // 7. AI Contexts & Action Logs
    // ============================================================

    pub fn insert_ai_context(
        &self,
        conversation_id: Option<i64>,
        city_id: Option<i64>,
        context_type: &str,
        context_json: &str,
    ) -> AppResult<i64> {
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let effective_type = if context_type.trim().is_empty() {
            "copilot_snapshot"
        } else {
            context_type.trim()
        };

        conn.execute(
            "INSERT INTO ai_contexts (
                conversation_id, city_id, context_type, schema_version,
                context_json, data_source, created_at
            ) VALUES (?1, ?2, ?3, '2.0', ?4, 'ai_copilot', ?5)",
            params![conversation_id, city_id, effective_type, context_json, &now],
        )?;
        Ok(conn.last_insert_rowid())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_ai_action_log(
        &self,
        conversation_id: Option<i64>,
        city_id: Option<i64>,
        intent: &str,
        mode: &str,
        status: &str,
        latency_ms: i64,
        summary: &str,
    ) -> AppResult<AiActionLog> {
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let effective_latency = latency_ms.max(0);

        conn.execute(
            "INSERT INTO ai_action_logs (
                conversation_id, city_id, intent, mode, status,
                latency_ms, summary, data_source, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'ai_copilot', ?8)",
            params![
                conversation_id,
                city_id,
                intent.trim(),
                mode.trim(),
                status.trim(),
                effective_latency,
                summary,
                &now,
            ],
        )?;
        let id = conn.last_insert_rowid();

        Ok(AiActionLog {
            id,
            conversation_id,
            city_id,
            intent: intent.trim().to_string(),
            mode: mode.trim().to_string(),
            status: status.trim().to_string(),
            latency_ms: effective_latency,
            summary: summary.to_string(),
            data_source: "ai_copilot".to_string(),
            created_at: now,
        })
    }

    pub fn list_ai_action_logs(&self, limit: usize) -> AppResult<Vec<AiActionLog>> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, conversation_id, city_id, intent, mode, status,
                    latency_ms, summary, data_source, created_at
             FROM ai_action_logs
             ORDER BY created_at DESC, id DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], row_to_ai_action_log)?;
        let mut logs = Vec::new();
        for item in rows {
            logs.push(item?);
        }
        Ok(logs)
    }

    // ============================================================
    // 8. Time Machine & Annual Reports
    // ============================================================

    pub fn upsert_timeline_snapshots(&self, items: &[TimelineSnapshot]) -> AppResult<()> {
        if items.is_empty() {
            return Ok(());
        }
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        {
            let mut stmt = tx.prepare(
                "INSERT INTO timeline_snapshots (
                    city_id, snapshot_date, source_kind,
                    temp_max, temp_min, temp_mean,
                    precipitation_sum, wind_speed_max, weather_code,
                    payload_json, data_source, recorded_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                ON CONFLICT(city_id, snapshot_date, source_kind) DO UPDATE SET
                    temp_max = excluded.temp_max,
                    temp_min = excluded.temp_min,
                    temp_mean = excluded.temp_mean,
                    precipitation_sum = excluded.precipitation_sum,
                    wind_speed_max = excluded.wind_speed_max,
                    weather_code = excluded.weather_code,
                    payload_json = excluded.payload_json,
                    data_source = excluded.data_source,
                    recorded_at = excluded.recorded_at",
            )?;

            for item in items {
                let payload_json = if item.source_label.trim().is_empty() {
                    None
                } else {
                    Some(serde_json::to_string(&TimelinePayloadEnvelope {
                        source_label: item.source_label.clone(),
                    })?)
                };
                let recorded_at = if item.recorded_at.trim().is_empty() {
                    now.as_str()
                } else {
                    item.recorded_at.trim()
                };
                stmt.execute(params![
                    item.city_id,
                    item.snapshot_date.trim(),
                    item.source_kind.trim(),
                    item.temp_max,
                    item.temp_min,
                    item.temp_mean,
                    item.precipitation_sum,
                    item.wind_speed_max,
                    item.weather_code,
                    payload_json,
                    item.data_source.trim(),
                    recorded_at,
                ])?;
            }
        }

        tx.commit()?;
        Ok(())
    }

    pub fn list_timeline_snapshots(
        &self,
        city_id: i64,
        start_date: &str,
        end_date: &str,
    ) -> AppResult<Vec<TimelineSnapshot>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, city_id, snapshot_date, source_kind,
                    temp_max, temp_min, temp_mean,
                    precipitation_sum, wind_speed_max, weather_code,
                    payload_json, data_source, recorded_at
             FROM timeline_snapshots
             WHERE city_id = ?1 AND snapshot_date >= ?2 AND snapshot_date <= ?3
             ORDER BY snapshot_date ASC, source_kind ASC, id ASC",
        )?;
        let rows = stmt.query_map(
            params![city_id, start_date.trim(), end_date.trim()],
            row_to_timeline_snapshot,
        )?;
        let mut snapshots = Vec::new();
        for item in rows {
            snapshots.push(item?);
        }
        Ok(snapshots)
    }

    pub fn get_annual_weather_report(
        &self,
        city_id: i64,
        year: i32,
    ) -> AppResult<Option<AnnualWeatherReport>> {
        let conn = self.lock_conn()?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT report_json
                 FROM annual_weather_reports
                 WHERE city_id = ?1 AND year = ?2",
                params![city_id, year],
                |row| row.get(0),
            )
            .optional()?;

        match raw {
            Some(json_str) => Ok(Some(serde_json::from_str(&json_str)?)),
            None => Ok(None),
        }
    }

    pub fn upsert_annual_weather_report(&self, report: &AnnualWeatherReport) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let report_json = serde_json::to_string(report)?;
        let wrapped_poster_json = serde_json::to_string(&report.wrapped_poster)?;
        let data_source = if report.data_source.trim().is_empty() {
            "open_meteo_historical_reanalysis"
        } else {
            report.data_source.trim()
        };
        let generated_at = if report.generated_at.trim().is_empty() {
            now.as_str()
        } else {
            report.generated_at.trim()
        };

        conn.execute(
            "INSERT INTO annual_weather_reports (
                city_id, year, days_analyzed, report_json, wrapped_poster_json,
                data_source, generated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(city_id, year) DO UPDATE SET
                days_analyzed = excluded.days_analyzed,
                report_json = excluded.report_json,
                wrapped_poster_json = excluded.wrapped_poster_json,
                data_source = excluded.data_source,
                generated_at = excluded.generated_at",
            params![
                report.city_id,
                report.year,
                report.days_analyzed,
                &report_json,
                &wrapped_poster_json,
                data_source,
                generated_at,
            ],
        )?;
        Ok(())
    }

    // ============================================================
    // 9. Calendar Sources, Events & Weather Links
    // ============================================================

    pub fn list_calendar_sources(&self) -> AppResult<Vec<CalendarSource>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, name, provider, source_url, access_scope, auth_status,
                    enabled, last_synced_at, last_error, data_source, created_at, updated_at
             FROM calendar_sources
             ORDER BY CASE provider WHEN 'local' THEN 0 ELSE 1 END ASC, id ASC",
        )?;
        let rows = stmt.query_map([], row_to_calendar_source)?;
        let mut sources = Vec::new();
        for item in rows {
            sources.push(item?);
        }
        Ok(sources)
    }

    pub fn get_calendar_source(&self, source_id: i64) -> AppResult<Option<CalendarSource>> {
        let conn = self.lock_conn()?;
        query_calendar_source_by_id(&conn, source_id)
    }

    pub fn add_calendar_source(&self, input: &NewCalendarSourceInput) -> AppResult<CalendarSource> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation("日历源名称不能为空".to_string()));
        }

        let provider = input.provider.trim().to_ascii_lowercase();
        if !matches!(provider.as_str(), "local" | "ics" | "outlook" | "google") {
            return Err(AppError::Validation(format!(
                "不支持的日历源类型: {}",
                input.provider
            )));
        }

        let source_url = input
            .source_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let auth_status = if provider == "local" || source_url.is_some() {
            "connected"
        } else {
            "unconfigured"
        };

        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        conn.execute(
            "INSERT INTO calendar_sources (
                name, provider, source_url, access_scope, auth_status,
                enabled, last_synced_at, last_error, data_source, created_at, updated_at
            ) VALUES (?1, ?2, ?3, 'read_only', ?4, 1, NULL, NULL, 'calendar_service', ?5, ?6)",
            params![name, &provider, &source_url, auth_status, &now, &now],
        )?;
        let id = conn.last_insert_rowid();

        query_calendar_source_by_id(&conn, id)?
            .ok_or_else(|| AppError::NotFound(format!("创建日历源后未找到记录 ID: {}", id)))
    }

    pub fn update_calendar_source_status(
        &self,
        source_id: i64,
        auth_status: &str,
        last_synced_at: Option<&str>,
        last_error: Option<&str>,
        clear_url: bool,
    ) -> AppResult<CalendarSource> {
        let auth_status = auth_status.trim();
        if auth_status.is_empty() {
            return Err(AppError::Validation("日历源认证状态不能为空".to_string()));
        }

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        let affected = tx.execute(
            "UPDATE calendar_sources
             SET auth_status = ?1,
                 last_synced_at = COALESCE(?2, last_synced_at),
                 last_error = ?3,
                 source_url = CASE WHEN ?4 = 1 THEN NULL ELSE source_url END,
                 updated_at = ?5
             WHERE id = ?6",
            params![
                auth_status,
                last_synced_at,
                last_error,
                if clear_url { 1_i64 } else { 0_i64 },
                &now,
                source_id,
            ],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到日历源 ID: {}",
                source_id
            )));
        }

        let updated = query_calendar_source_by_id(&tx, source_id)?
            .ok_or_else(|| AppError::NotFound(format!("未找到日历源 ID: {}", source_id)))?;
        tx.commit()?;
        Ok(updated)
    }

    pub fn delete_calendar_source(&self, source_id: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "DELETE FROM calendar_sources WHERE id = ?1",
            params![source_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到日历源 ID: {}",
                source_id
            )));
        }
        Ok(())
    }

    pub fn upsert_calendar_event(
        &self,
        source_id: i64,
        external_uid: &str,
        input: &NewCalendarEventInput,
        data_source: &str,
    ) -> AppResult<i64> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err(AppError::Validation("日程标题不能为空".to_string()));
        }
        let external_uid = external_uid.trim();
        if external_uid.is_empty() {
            return Err(AppError::Validation("日程外部标识不能为空".to_string()));
        }
        let start_at = input.start_at.trim();
        let end_at = input.end_at.trim();
        if start_at.is_empty() || end_at.is_empty() {
            return Err(AppError::Validation("日程开始和结束时间不能为空".to_string()));
        }

        let timezone = input
            .timezone
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("UTC");
        let all_day = if input.all_day.unwrap_or(false) {
            1_i64
        } else {
            0_i64
        };
        let effective_source = if data_source.trim().is_empty() {
            "calendar_service"
        } else {
            data_source.trim()
        };

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        tx.execute(
            "INSERT INTO calendar_events (
                source_id, external_uid, title, description, location,
                start_at, end_at, timezone, all_day, city_id,
                data_source, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            ON CONFLICT(source_id, external_uid) DO UPDATE SET
                title = excluded.title,
                description = excluded.description,
                location = excluded.location,
                start_at = excluded.start_at,
                end_at = excluded.end_at,
                timezone = excluded.timezone,
                all_day = excluded.all_day,
                city_id = excluded.city_id,
                data_source = excluded.data_source,
                updated_at = excluded.updated_at",
            params![
                source_id,
                external_uid,
                title,
                &input.description,
                &input.location,
                start_at,
                end_at,
                timezone,
                all_day,
                input.city_id,
                effective_source,
                &now,
                &now,
            ],
        )?;

        let event_id: i64 = tx.query_row(
            "SELECT id FROM calendar_events WHERE source_id = ?1 AND external_uid = ?2",
            params![source_id, external_uid],
            |row| row.get(0),
        )?;

        tx.commit()?;
        Ok(event_id)
    }

    pub fn upsert_calendar_weather_link(&self, link: &CalendarWeatherLink) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let risk_level = if link.risk_level.trim().is_empty() {
            "unknown"
        } else {
            link.risk_level.trim()
        };
        let data_source = if link.data_source.trim().is_empty() {
            "open_meteo_forecast"
        } else {
            link.data_source.trim()
        };
        let evaluated_at = if link.evaluated_at.trim().is_empty() {
            now.as_str()
        } else {
            link.evaluated_at.trim()
        };

        conn.execute(
            "INSERT INTO calendar_weather_links (
                event_id, city_id, risk_level, summary,
                temp_expected, precip_probability, wind_speed, weather_code,
                data_source, evaluated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(event_id) DO UPDATE SET
                city_id = excluded.city_id,
                risk_level = excluded.risk_level,
                summary = excluded.summary,
                temp_expected = excluded.temp_expected,
                precip_probability = excluded.precip_probability,
                wind_speed = excluded.wind_speed,
                weather_code = excluded.weather_code,
                data_source = excluded.data_source,
                evaluated_at = excluded.evaluated_at",
            params![
                link.event_id,
                link.city_id,
                risk_level,
                &link.summary,
                link.temp_expected,
                link.precip_probability,
                link.wind_speed,
                link.weather_code,
                data_source,
                evaluated_at,
            ],
        )?;
        Ok(())
    }

    pub fn list_calendar_events_in_range(
        &self,
        start_date: &str,
        end_date: &str,
    ) -> AppResult<Vec<CalendarEventItem>> {
        let conn = self.lock_conn()?;
        let start = start_date.trim();
        let end = end_date.trim();

        let mut events = Vec::new();
        if let Ok(end_naive) = NaiveDate::parse_from_str(end, "%Y-%m-%d") {
            let next_day = (end_naive + Duration::days(1))
                .format("%Y-%m-%d")
                .to_string();
            let mut stmt = conn.prepare(
                "SELECT e.id, e.source_id, s.name, s.provider, e.external_uid,
                        e.title, e.description, e.location, e.start_at, e.end_at,
                        e.timezone, e.all_day, e.city_id, e.data_source,
                        l.event_id, l.city_id, l.risk_level, l.summary,
                        l.temp_expected, l.precip_probability, l.wind_speed,
                        l.weather_code, l.data_source, l.evaluated_at
                 FROM calendar_events e
                 INNER JOIN calendar_sources s ON s.id = e.source_id
                 LEFT JOIN calendar_weather_links l ON l.event_id = e.id
                 WHERE e.end_at >= ?1 AND e.start_at < ?2
                 ORDER BY e.start_at ASC, e.id ASC",
            )?;
            let rows = stmt.query_map(params![start, &next_day], row_to_calendar_event_item)?;
            for item in rows {
                events.push(item?);
            }
        } else {
            let mut stmt = conn.prepare(
                "SELECT e.id, e.source_id, s.name, s.provider, e.external_uid,
                        e.title, e.description, e.location, e.start_at, e.end_at,
                        e.timezone, e.all_day, e.city_id, e.data_source,
                        l.event_id, l.city_id, l.risk_level, l.summary,
                        l.temp_expected, l.precip_probability, l.wind_speed,
                        l.weather_code, l.data_source, l.evaluated_at
                 FROM calendar_events e
                 INNER JOIN calendar_sources s ON s.id = e.source_id
                 LEFT JOIN calendar_weather_links l ON l.event_id = e.id
                 WHERE e.end_at >= ?1 AND e.start_at <= ?2
                 ORDER BY e.start_at ASC, e.id ASC",
            )?;
            let rows = stmt.query_map(params![start, end], row_to_calendar_event_item)?;
            for item in rows {
                events.push(item?);
            }
        }

        Ok(events)
    }

    pub fn delete_calendar_event(&self, event_id: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "DELETE FROM calendar_events WHERE id = ?1",
            params![event_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("未找到日程 ID: {}", event_id)));
        }
        Ok(())
    }

    pub fn get_or_create_local_calendar_source(&self) -> AppResult<CalendarSource> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;

        let existing = tx
            .query_row(
                "SELECT id, name, provider, source_url, access_scope, auth_status,
                        enabled, last_synced_at, last_error, data_source, created_at, updated_at
                 FROM calendar_sources
                 WHERE provider = 'local'
                 ORDER BY id ASC
                 LIMIT 1",
                [],
                row_to_calendar_source,
            )
            .optional()?;

        if let Some(source) = existing {
            tx.commit()?;
            return Ok(source);
        }

        let now = now_rfc3339();
        tx.execute(
            "INSERT INTO calendar_sources (
                name, provider, source_url, access_scope, auth_status,
                enabled, last_synced_at, last_error, data_source, created_at, updated_at
            ) VALUES ('本地天气日程', 'local', NULL, 'read_only', 'connected', 1, NULL, NULL, 'calendar_service', ?1, ?2)",
            params![&now, &now],
        )?;
        let id = tx.last_insert_rowid();
        let created = query_calendar_source_by_id(&tx, id)?
            .ok_or_else(|| AppError::NotFound(format!("创建本地日历源失败 ID: {}", id)))?;
        tx.commit()?;
        Ok(created)
    }

    // ============================================================
    // 10. Confidence Engine
    // ============================================================

    pub fn upsert_data_source_status(&self, rec: &DataSourceStatusRecord) -> AppResult<()> {
        let source_id = rec.source_id.trim();
        if source_id.is_empty() {
            return Err(AppError::Validation("数据源 ID 不能为空".to_string()));
        }

        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let updated_at = if rec.updated_at.trim().is_empty() {
            now.as_str()
        } else {
            rec.updated_at.trim()
        };

        conn.execute(
            "INSERT INTO data_source_status (
                source_id, display_name, model_version, status,
                last_success_at, last_attempt_at, latency_ms,
                data_delay_seconds, last_error, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(source_id) DO UPDATE SET
                display_name = excluded.display_name,
                model_version = excluded.model_version,
                status = excluded.status,
                last_success_at = COALESCE(excluded.last_success_at, data_source_status.last_success_at),
                last_attempt_at = excluded.last_attempt_at,
                latency_ms = excluded.latency_ms,
                data_delay_seconds = excluded.data_delay_seconds,
                last_error = excluded.last_error,
                updated_at = excluded.updated_at",
            params![
                source_id,
                &rec.display_name,
                &rec.model_version,
                &rec.status,
                &rec.last_success_at,
                &rec.last_attempt_at,
                rec.latency_ms,
                rec.data_delay_seconds,
                &rec.last_error,
                updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn list_data_source_statuses(&self) -> AppResult<Vec<DataSourceStatusRecord>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT source_id, display_name, model_version, status,
                    last_success_at, last_attempt_at, latency_ms,
                    data_delay_seconds, last_error, updated_at
             FROM data_source_status
             ORDER BY source_id ASC",
        )?;
        let rows = stmt.query_map([], row_to_data_source_status)?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_forecast_run(
        &self,
        city_id: i64,
        model_name: &str,
        run_time: &str,
        target_date: &str,
        t_max: Option<f64>,
        t_min: Option<f64>,
        precip_sum: Option<f64>,
        precip_prob: Option<f64>,
        wind_max: Option<f64>,
        data_source: &str,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let effective_source = if data_source.trim().is_empty() {
            "open_meteo_forecast"
        } else {
            data_source.trim()
        };

        conn.execute(
            "INSERT INTO forecast_runs (
                city_id, model_name, run_time, target_date,
                predicted_temp_max, predicted_temp_min, predicted_precip_sum,
                predicted_precip_prob, predicted_wind_max, payload_json,
                data_source, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11)
            ON CONFLICT(city_id, model_name, run_time, target_date) DO UPDATE SET
                predicted_temp_max = excluded.predicted_temp_max,
                predicted_temp_min = excluded.predicted_temp_min,
                predicted_precip_sum = excluded.predicted_precip_sum,
                predicted_precip_prob = excluded.predicted_precip_prob,
                predicted_wind_max = excluded.predicted_wind_max,
                data_source = excluded.data_source,
                created_at = excluded.created_at",
            params![
                city_id,
                model_name.trim(),
                run_time.trim(),
                target_date.trim(),
                t_max,
                t_min,
                precip_sum,
                precip_prob,
                wind_max,
                effective_source,
                &now,
            ],
        )?;
        Ok(())
    }

    pub fn list_forecast_runs_for_city(
        &self,
        city_id: i64,
        start_date: &str,
        end_date: &str,
    ) -> AppResult<Vec<TimelineSnapshot>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, city_id, model_name, run_time, target_date,
                    predicted_temp_max, predicted_temp_min, predicted_precip_sum,
                    predicted_wind_max, data_source
             FROM forecast_runs
             WHERE city_id = ?1 AND target_date >= ?2 AND target_date <= ?3
             ORDER BY target_date ASC, run_time DESC, id DESC",
        )?;
        let rows = stmt.query_map(
            params![city_id, start_date.trim(), end_date.trim()],
            |row| {
                let model_name: String = row.get(2)?;
                let temp_max: Option<f64> = row.get(5)?;
                let temp_min: Option<f64> = row.get(6)?;
                let temp_mean = match (temp_max, temp_min) {
                    (Some(hi), Some(lo)) => Some((hi + lo) / 2.0),
                    _ => None,
                };
                Ok(TimelineSnapshot {
                    id: row.get(0)?,
                    city_id: row.get(1)?,
                    snapshot_date: row.get(4)?,
                    source_kind: "historical_forecast".to_string(),
                    source_label: format!("历史预报归档 ({})", model_name),
                    temp_max,
                    temp_min,
                    temp_mean,
                    precipitation_sum: row.get(7)?,
                    wind_speed_max: row.get(8)?,
                    weather_code: None,
                    data_source: row.get(9)?,
                    recorded_at: row.get(3)?,
                })
            },
        )?;

        let mut snapshots = Vec::new();
        for item in rows {
            snapshots.push(item?);
        }
        Ok(snapshots)
    }

    #[allow(clippy::type_complexity)]
    pub fn list_unverified_forecast_runs(
        &self,
        city_id: i64,
        before_date: &str,
    ) -> AppResult<Vec<(String, String, String, Option<f64>, Option<f64>, Option<f64>)>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT fr.model_name, fr.run_time, fr.target_date,
                    fr.predicted_temp_max, fr.predicted_temp_min, fr.predicted_precip_sum
             FROM forecast_runs fr
             WHERE fr.city_id = ?1
               AND fr.target_date < ?2
               AND NOT EXISTS (
                   SELECT 1
                   FROM forecast_verifications fv
                   WHERE fv.city_id = fr.city_id
                     AND fv.model_name = fr.model_name
                     AND fv.target_date = fr.target_date
               )
             ORDER BY fr.target_date DESC, fr.run_time DESC",
        )?;
        let rows = stmt.query_map(params![city_id, before_date.trim()], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
            ))
        })?;

        let mut runs = Vec::new();
        for item in rows {
            runs.push(item?);
        }
        Ok(runs)
    }

    pub fn upsert_forecast_verification(
        &self,
        rec: &ForecastVerificationRecord,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let verified_at = if rec.verified_at.trim().is_empty() {
            now.as_str()
        } else {
            rec.verified_at.trim()
        };

        conn.execute(
            "INSERT INTO forecast_verifications (
                city_id, model_name, target_date, lead_days,
                predicted_temp_max, observed_temp_max, temp_max_abs_error,
                predicted_temp_min, observed_temp_min, temp_min_abs_error,
                predicted_precip_sum, observed_precip_sum, precip_abs_error,
                observation_source, verified_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
            ON CONFLICT(city_id, model_name, target_date, lead_days) DO UPDATE SET
                predicted_temp_max = excluded.predicted_temp_max,
                observed_temp_max = excluded.observed_temp_max,
                temp_max_abs_error = excluded.temp_max_abs_error,
                predicted_temp_min = excluded.predicted_temp_min,
                observed_temp_min = excluded.observed_temp_min,
                temp_min_abs_error = excluded.temp_min_abs_error,
                predicted_precip_sum = excluded.predicted_precip_sum,
                observed_precip_sum = excluded.observed_precip_sum,
                precip_abs_error = excluded.precip_abs_error,
                observation_source = excluded.observation_source,
                verified_at = excluded.verified_at",
            params![
                rec.city_id,
                rec.model_name.trim(),
                rec.target_date.trim(),
                rec.lead_days,
                rec.predicted_temp_max,
                rec.observed_temp_max,
                rec.temp_max_abs_error,
                rec.predicted_temp_min,
                rec.observed_temp_min,
                rec.temp_min_abs_error,
                rec.predicted_precip_sum,
                rec.observed_precip_sum,
                rec.precip_abs_error,
                rec.observation_source.trim(),
                verified_at,
            ],
        )?;
        Ok(())
    }

    pub fn list_forecast_verifications(
        &self,
        city_id: i64,
        limit: usize,
    ) -> AppResult<Vec<ForecastVerificationRecord>> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, city_id, model_name, target_date, lead_days,
                    predicted_temp_max, observed_temp_max, temp_max_abs_error,
                    predicted_temp_min, observed_temp_min, temp_min_abs_error,
                    predicted_precip_sum, observed_precip_sum, precip_abs_error,
                    observation_source, verified_at
             FROM forecast_verifications
             WHERE city_id = ?1
             ORDER BY target_date DESC, verified_at DESC, id DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(
            params![city_id, limit as i64],
            row_to_forecast_verification,
        )?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    // ============================================================
    // 11. Automation Engine
    // ============================================================

    pub fn list_automation_rules(&self) -> AppResult<Vec<AutomationRule>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, name, description, schema_version, rule_version, enabled,
                    trigger_json, conditions_json, actions_json, cooldown_minutes,
                    max_retries, last_triggered_at, created_at, updated_at
             FROM automation_rules
             ORDER BY id ASC",
        )?;
        let mut rows = stmt.query([])?;
        let mut rules = Vec::new();
        while let Some(row) = rows.next()? {
            rules.push(row_to_automation_rule(row)?);
        }
        Ok(rules)
    }

    pub fn get_automation_rule(&self, rule_id: i64) -> AppResult<Option<AutomationRule>> {
        let conn = self.lock_conn()?;
        query_automation_rule_by_id(&conn, rule_id)
    }

    pub fn save_automation_rule(&self, input: &AutomationRuleInput) -> AppResult<AutomationRule> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation("自动化规则名称不能为空".to_string()));
        }
        for action in &input.actions {
            if !ALLOWED_AUTOMATION_ACTIONS.contains(&action.kind.as_str()) {
                return Err(AppError::Validation(format!(
                    "不允许的自动化动作类型: {}",
                    action.kind
                )));
            }
        }

        let trigger_json = serde_json::to_string(&input.trigger)?;
        let conditions_json = serde_json::to_string(&input.conditions)?;
        let actions_json = serde_json::to_string(&input.actions)?;
        let cooldown_minutes = input.cooldown_minutes.max(0);
        let max_retries = input.max_retries.max(0);
        let enabled_flag = if input.enabled { 1_i64 } else { 0_i64 };

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        let rule_id = if let Some(existing_id) = input.id {
            let affected = tx.execute(
                "UPDATE automation_rules
                 SET name = ?1,
                     description = ?2,
                     rule_version = rule_version + 1,
                     enabled = ?3,
                     trigger_json = ?4,
                     conditions_json = ?5,
                     actions_json = ?6,
                     cooldown_minutes = ?7,
                     max_retries = ?8,
                     updated_at = ?9
                 WHERE id = ?10",
                params![
                    name,
                    input.description.trim(),
                    enabled_flag,
                    &trigger_json,
                    &conditions_json,
                    &actions_json,
                    cooldown_minutes,
                    max_retries,
                    &now,
                    existing_id,
                ],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound(format!(
                    "未找到自动化规则 ID: {}",
                    existing_id
                )));
            }
            existing_id
        } else {
            tx.execute(
                "INSERT INTO automation_rules (
                    name, description, schema_version, rule_version, enabled,
                    trigger_json, conditions_json, actions_json,
                    cooldown_minutes, max_retries, last_triggered_at,
                    data_source, created_at, updated_at
                ) VALUES (?1, ?2, '2.0', 1, ?3, ?4, ?5, ?6, ?7, ?8, NULL, 'automation_engine', ?9, ?10)",
                params![
                    name,
                    input.description.trim(),
                    enabled_flag,
                    &trigger_json,
                    &conditions_json,
                    &actions_json,
                    cooldown_minutes,
                    max_retries,
                    &now,
                    &now,
                ],
            )?;
            tx.last_insert_rowid()
        };

        let saved = query_automation_rule_by_id(&tx, rule_id)?
            .ok_or_else(|| AppError::NotFound(format!("保存自动化规则后未找到 ID: {}", rule_id)))?;
        tx.commit()?;
        Ok(saved)
    }

    pub fn toggle_automation_rule(&self, rule_id: i64, enabled: bool) -> AppResult<AutomationRule> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        let affected = tx.execute(
            "UPDATE automation_rules SET enabled = ?1, updated_at = ?2 WHERE id = ?3",
            params![if enabled { 1_i64 } else { 0_i64 }, &now, rule_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到自动化规则 ID: {}",
                rule_id
            )));
        }

        let updated = query_automation_rule_by_id(&tx, rule_id)?
            .ok_or_else(|| AppError::NotFound(format!("未找到自动化规则 ID: {}", rule_id)))?;
        tx.commit()?;
        Ok(updated)
    }

    pub fn mark_automation_rule_triggered(&self, rule_id: i64, timestamp: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let ts = if timestamp.trim().is_empty() {
            now_rfc3339()
        } else {
            timestamp.trim().to_string()
        };
        let now = now_rfc3339();

        let affected = conn.execute(
            "UPDATE automation_rules
             SET last_triggered_at = ?1, updated_at = ?2
             WHERE id = ?3",
            params![&ts, &now, rule_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到自动化规则 ID: {}",
                rule_id
            )));
        }
        Ok(())
    }

    pub fn delete_automation_rule(&self, rule_id: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "DELETE FROM automation_rules WHERE id = ?1",
            params![rule_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到自动化规则 ID: {}",
                rule_id
            )));
        }
        Ok(())
    }

    pub fn has_recent_automation_dedup(
        &self,
        rule_id: i64,
        dedup_key: &str,
        cooldown_minutes: i32,
    ) -> AppResult<bool> {
        if cooldown_minutes <= 0 {
            return Ok(false);
        }
        let conn = self.lock_conn()?;
        let last_executed: Option<String> = conn
            .query_row(
                "SELECT executed_at
                 FROM automation_executions
                 WHERE rule_id = ?1
                   AND dedup_key = ?2
                   AND is_test = 0
                   AND status IN ('success', 'retried_success')
                 ORDER BY executed_at DESC, id DESC
                 LIMIT 1",
                params![rule_id, dedup_key],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(ts) = last_executed {
            if let Ok(dt) = DateTime::parse_from_rfc3339(&ts) {
                let elapsed = Utc::now().signed_duration_since(dt.with_timezone(&Utc));
                return Ok(elapsed < Duration::minutes(i64::from(cooldown_minutes)));
            }
        }
        Ok(false)
    }

    pub fn insert_automation_execution(
        &self,
        exec: &AutomationExecution,
    ) -> AppResult<AutomationExecution> {
        let conn = self.lock_conn()?;
        let actions_json = serde_json::to_string(&exec.actions_executed)?;
        let executed_at = if exec.executed_at.trim().is_empty() {
            now_rfc3339()
        } else {
            exec.executed_at.clone()
        };

        conn.execute(
            "INSERT INTO automation_executions (
                rule_id, rule_version, city_id, event_id, dedup_key,
                is_test, attempt, status, trigger_summary,
                actions_executed_json, error_message, executed_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                exec.rule_id,
                exec.rule_version,
                exec.city_id,
                &exec.event_id,
                &exec.dedup_key,
                if exec.is_test { 1_i64 } else { 0_i64 },
                exec.attempt,
                &exec.status,
                &exec.trigger_summary,
                &actions_json,
                &exec.error_message,
                &executed_at,
            ],
        )?;
        let id = conn.last_insert_rowid();

        let mut inserted = exec.clone();
        inserted.id = id;
        inserted.executed_at = executed_at;
        Ok(inserted)
    }

    pub fn list_automation_executions(&self, limit: usize) -> AppResult<Vec<AutomationExecution>> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, rule_id, rule_version, city_id, event_id, dedup_key,
                    is_test, attempt, status, trigger_summary,
                    actions_executed_json, error_message, executed_at
             FROM automation_executions
             ORDER BY executed_at DESC, id DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], row_to_automation_execution)?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    // ============================================================
    // 12. Travel Planner
    // ============================================================

    pub fn list_travel_plans(&self) -> AppResult<Vec<TravelPlan>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, title, notes, start_date, end_date, status, created_at, updated_at
             FROM travel_plans
             ORDER BY start_date ASC, id DESC",
        )?;
        let plan_rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, String>(7)?,
            ))
        })?;

        let mut plans = Vec::new();
        for item in plan_rows {
            let (id, title, notes, start_date, end_date, status, created_at, updated_at) = item?;
            let destinations = query_travel_destinations_for_plan(&conn, id)?;
            plans.push(TravelPlan {
                id,
                title,
                notes,
                start_date,
                end_date,
                status,
                destinations,
                created_at,
                updated_at,
            });
        }
        Ok(plans)
    }

    pub fn get_travel_plan(&self, plan_id: i64) -> AppResult<Option<TravelPlan>> {
        let conn = self.lock_conn()?;
        let plan_meta = conn
            .query_row(
                "SELECT id, title, notes, start_date, end_date, status, created_at, updated_at
                 FROM travel_plans
                 WHERE id = ?1",
                params![plan_id],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, String>(7)?,
                    ))
                },
            )
            .optional()?;

        match plan_meta {
            Some((id, title, notes, start_date, end_date, status, created_at, updated_at)) => {
                let destinations = query_travel_destinations_for_plan(&conn, id)?;
                Ok(Some(TravelPlan {
                    id,
                    title,
                    notes,
                    start_date,
                    end_date,
                    status,
                    destinations,
                    created_at,
                    updated_at,
                }))
            }
            None => Ok(None),
        }
    }

    pub fn create_travel_plan(&self, input: &NewTravelPlanInput) -> AppResult<TravelPlan> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err(AppError::Validation("行程名称不能为空".to_string()));
        }
        let start_date = input.start_date.trim();
        let end_date = input.end_date.trim();
        if start_date.is_empty() || end_date.is_empty() {
            return Err(AppError::Validation("行程起止日期不能为空".to_string()));
        }
        if end_date < start_date {
            return Err(AppError::Validation("行程结束日期不能早于开始日期".to_string()));
        }

        let notes = input.notes.as_deref().map(str::trim).unwrap_or("");
        let conn = self.lock_conn()?;
        let now = now_rfc3339();

        conn.execute(
            "INSERT INTO travel_plans (
                title, notes, start_date, end_date, status,
                data_source, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, 'planning', 'travel_planner', ?5, ?6)",
            params![title, notes, start_date, end_date, &now, &now],
        )?;
        let id = conn.last_insert_rowid();

        Ok(TravelPlan {
            id,
            title: title.to_string(),
            notes: notes.to_string(),
            start_date: start_date.to_string(),
            end_date: end_date.to_string(),
            status: "planning".to_string(),
            destinations: Vec::new(),
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn delete_travel_plan(&self, plan_id: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute("DELETE FROM travel_plans WHERE id = ?1", params![plan_id])?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到旅行计划 ID: {}",
                plan_id
            )));
        }
        Ok(())
    }

    pub fn add_travel_destination(
        &self,
        input: &NewTravelDestinationInput,
    ) -> AppResult<TravelDestination> {
        let city_name = input.city_name.trim();
        if city_name.is_empty() {
            return Err(AppError::Validation("目的地城市名称不能为空".to_string()));
        }
        let arrival_date = input.arrival_date.trim();
        let departure_date = input.departure_date.trim();
        if arrival_date.is_empty() || departure_date.is_empty() {
            return Err(AppError::Validation("目的地到达和离开日期不能为空".to_string()));
        }
        if departure_date < arrival_date {
            return Err(AppError::Validation("离开日期不能早于到达日期".to_string()));
        }
        if !input.latitude.is_finite() || input.latitude < -90.0 || input.latitude > 90.0 {
            return Err(AppError::Validation("目的地纬度超出有效范围 (-90..=90)".to_string()));
        }
        if !input.longitude.is_finite() || input.longitude < -180.0 || input.longitude > 180.0 {
            return Err(AppError::Validation(
                "目的地经度超出有效范围 (-180..=180)".to_string(),
            ));
        }

        let timezone = if input.timezone.trim().is_empty() {
            "auto"
        } else {
            input.timezone.trim()
        };
        let notes = input.notes.as_deref().map(str::trim).unwrap_or("");

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;

        let plan_exists: i64 = tx.query_row(
            "SELECT COUNT(1) FROM travel_plans WHERE id = ?1",
            params![input.plan_id],
            |row| row.get(0),
        )?;
        if plan_exists == 0 {
            return Err(AppError::NotFound(format!(
                "未找到旅行计划 ID: {}",
                input.plan_id
            )));
        }

        let next_sort_order: i32 = tx.query_row(
            "SELECT COALESCE(MAX(sort_order) + 1, 0)
             FROM travel_destinations
             WHERE plan_id = ?1",
            params![input.plan_id],
            |row| row.get(0),
        )?;

        let now = now_rfc3339();
        tx.execute(
            "INSERT INTO travel_destinations (
                plan_id, city_name, country, admin1, latitude, longitude,
                timezone, arrival_date, departure_date, sort_order, notes, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                input.plan_id,
                city_name,
                input.country.trim(),
                input.admin1.trim(),
                input.latitude,
                input.longitude,
                timezone,
                arrival_date,
                departure_date,
                next_sort_order,
                notes,
                &now,
            ],
        )?;
        let id = tx.last_insert_rowid();

        tx.execute(
            "UPDATE travel_plans SET updated_at = ?1 WHERE id = ?2",
            params![&now, input.plan_id],
        )?;
        tx.commit()?;

        Ok(TravelDestination {
            id,
            plan_id: input.plan_id,
            city_name: city_name.to_string(),
            country: input.country.trim().to_string(),
            admin1: input.admin1.trim().to_string(),
            latitude: input.latitude,
            longitude: input.longitude,
            timezone: timezone.to_string(),
            arrival_date: arrival_date.to_string(),
            departure_date: departure_date.to_string(),
            sort_order: next_sort_order,
            notes: notes.to_string(),
            weather: None,
        })
    }

    pub fn delete_travel_destination(&self, destination_id: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "DELETE FROM travel_destinations WHERE id = ?1",
            params![destination_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到旅行目的地 ID: {}",
                destination_id
            )));
        }
        Ok(())
    }

    pub fn upsert_travel_weather_snapshot(&self, snap: &TravelWeatherSnapshot) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = now_rfc3339();
        let packing_json = serde_json::to_string(&snap.packing)?;
        let activities_json = serde_json::to_string(&snap.activities)?;
        let daily_json = serde_json::to_string(&snap.daily)?;
        let evaluated_at = if snap.evaluated_at.trim().is_empty() {
            now.as_str()
        } else {
            snap.evaluated_at.trim()
        };

        conn.execute(
            "INSERT INTO travel_weather_snapshots (
                destination_id, data_source, is_climate_estimate, weather_score,
                avg_temp_max, avg_temp_min, total_precip_mm, rainy_days, max_wind_kmh,
                summary, packing_json, activities_json, daily_json, disclaimer, evaluated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
            ON CONFLICT(destination_id) DO UPDATE SET
                data_source = excluded.data_source,
                is_climate_estimate = excluded.is_climate_estimate,
                weather_score = excluded.weather_score,
                avg_temp_max = excluded.avg_temp_max,
                avg_temp_min = excluded.avg_temp_min,
                total_precip_mm = excluded.total_precip_mm,
                rainy_days = excluded.rainy_days,
                max_wind_kmh = excluded.max_wind_kmh,
                summary = excluded.summary,
                packing_json = excluded.packing_json,
                activities_json = excluded.activities_json,
                daily_json = excluded.daily_json,
                disclaimer = excluded.disclaimer,
                evaluated_at = excluded.evaluated_at",
            params![
                snap.destination_id,
                snap.data_source.trim(),
                if snap.is_climate_estimate { 1_i64 } else { 0_i64 },
                snap.weather_score,
                snap.avg_temp_max,
                snap.avg_temp_min,
                snap.total_precip_mm,
                snap.rainy_days,
                snap.max_wind_kmh,
                &snap.summary,
                &packing_json,
                &activities_json,
                &daily_json,
                &snap.disclaimer,
                evaluated_at,
            ],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{MonthlyClimateStat, NewCityInput, WrappedPosterData};
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn test_v1_to_v2_to_v3_upgrade_preserves_all_v1_data() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("upgrade_v1.db");

        // Simulate a real v1.0.0 database containing only migration 001 + user data
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(include_str!("../../migrations/001_init.sql"))
                .unwrap();
            conn.execute(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, '001_init', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO cities (
                    name, local_name, country, country_code, admin1,
                    latitude, longitude, timezone, is_default, sort_order,
                    is_auto_located, created_at, updated_at
                ) VALUES ('Hangzhou', '杭州', 'China', 'CN', 'Zhejiang', 30.2741, 120.1551, 'Asia/Shanghai', 1, 0, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO user_settings (key, value, updated_at) VALUES ('cities_seeded', '1', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO user_settings (key, value, updated_at) VALUES ('temperature_unit', 'fahrenheit', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO user_settings (key, value, updated_at) VALUES ('language', 'en-US', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
        }

        // Open with v2.0.0 Database::open_at -> automatically upgrades 1 -> 2 -> 3 and seeds defaults
        let db = Database::open_at(db_path.clone(), false).unwrap();
        let info = db.get_database_info().unwrap();
        assert_eq!(info.schema_version, 3);
        assert_eq!(info.city_count, 1);

        // v1.0.0 city and settings are 100% preserved
        let cities = db.list_cities().unwrap();
        assert_eq!(cities.len(), 1);
        assert_eq!(cities[0].name, "Hangzhou");
        assert_eq!(cities[0].local_name.as_deref(), Some("杭州"));
        assert!(cities[0].is_default);

        let settings = db.get_settings().unwrap();
        assert_eq!(settings.temperature_unit, "fahrenheit");
        assert_eq!(settings.language, "en-US");

        // v1.5.0 & v2.0.0 defaults are seeded
        let themes = db.list_desktop_themes().unwrap();
        assert_eq!(themes.len(), 6);
        assert!(themes.iter().any(|t| t.slug == "weather-auto-clear" && t.is_active));
        assert!(themes.iter().any(|t| t.slug == "weather-sunrise-gold"));
        assert!(themes.iter().any(|t| t.slug == "weather-sunset-amber"));
        assert!(themes.iter().any(|t| t.slug == "weather-night-indigo"));
        assert!(themes.iter().any(|t| t.slug == "weather-rain-slate"));
        assert!(themes.iter().any(|t| t.slug == "weather-snow-frost"));

        let wallpapers = db.list_wallpaper_profiles().unwrap();
        assert_eq!(wallpapers.len(), 3);
        assert!(wallpapers.iter().all(|w| w.mode == "procedural_weather" && w.is_builtin));

        let cal_sources = db.list_calendar_sources().unwrap();
        assert_eq!(cal_sources.len(), 1);
        assert_eq!(cal_sources[0].name, "本地天气日程");
        assert_eq!(cal_sources[0].provider, "local");
        assert_eq!(cal_sources[0].access_scope, "read_only");
        assert_eq!(cal_sources[0].auth_status, "connected");

        let rules = db.list_automation_rules().unwrap();
        assert_eq!(rules.len(), 2);
        assert!(rules.iter().all(|r| !r.enabled));
        assert!(rules.iter().any(|r| r.name == "降雨概率提醒与主题切换"));
        assert!(rules.iter().any(|r| r.name == "高温防暑桌面提醒"));

        // Re-opening is completely idempotent (no duplicate seeds)
        drop(db);
        let db2 = Database::open_at(db_path, false).unwrap();
        assert_eq!(db2.list_desktop_themes().unwrap().len(), 6);
        assert_eq!(db2.list_wallpaper_profiles().unwrap().len(), 3);
        assert_eq!(db2.list_calendar_sources().unwrap().len(), 1);
        assert_eq!(db2.list_automation_rules().unwrap().len(), 2);
    }

    #[test]
    fn test_event_log_trimming_and_raw_settings() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("events.db"), false).unwrap();

        // Raw settings helpers do not disrupt UserSettings
        assert!(db.get_setting_raw("ambient_auto_theme").unwrap().is_none());
        db.set_setting_raw("ambient_auto_theme", "true").unwrap();
        assert_eq!(
            db.get_setting_raw("ambient_auto_theme").unwrap().as_deref(),
            Some("true")
        );
        db.set_setting_raw("ambient_auto_theme", "false").unwrap();
        assert_eq!(
            db.get_setting_raw("ambient_auto_theme").unwrap().as_deref(),
            Some("false")
        );
        assert_eq!(db.get_settings().unwrap().language, "zh-CN");

        // Insert 505 events and verify trim keeps latest 500
        for i in 0..505_i64 {
            let evt = WeatherEvent {
                event_id: format!("evt-{:04}", i),
                event_type: "WeatherUpdated".to_string(),
                city_id: Some(1),
                occurred_at: format!("2026-07-01T00:{:02}:{:02}.000Z", i / 60, i % 60),
                source: "open_meteo".to_string(),
                payload: json!({ "seq": i }),
                schema_version: "2.0".to_string(),
            };
            db.insert_weather_event_log(&evt).unwrap();
        }

        let all_kept = db.list_recent_weather_events(600).unwrap();
        assert_eq!(all_kept.len(), 500);
        assert_eq!(all_kept[0].event_id, "evt-0504");
        assert_eq!(all_kept[499].event_id, "evt-0005");
        assert_eq!(all_kept[0].payload["seq"], json!(504));
    }

    #[test]
    fn test_themes_wallpapers_and_lifestyle_crud() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("ambient.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        // Desktop themes activation
        let rain_theme = db.set_active_desktop_theme("weather-rain-slate").unwrap();
        assert!(rain_theme.is_active);
        assert_eq!(rain_theme.slug, "weather-rain-slate");
        let themes = db.list_desktop_themes().unwrap();
        assert_eq!(themes.iter().filter(|t| t.is_active).count(), 1);
        assert!(db.set_active_desktop_theme("nonexistent-theme").is_err());

        // Wallpaper profiles add & delete
        let added = db
            .add_wallpaper_profile(&NewWallpaperProfileInput {
                name: "自定义海滩壁纸".to_string(),
                mode: "custom_image".to_string(),
                weather_scene: "clear".to_string(),
                image_path: Some("C:/Wallpapers/beach.png".to_string()),
                fit_mode: Some("fill".to_string()),
            })
            .unwrap();
        assert_eq!(added.name, "自定义海滩壁纸");
        assert!(!added.is_builtin);
        assert_eq!(db.list_wallpaper_profiles().unwrap().len(), 4);

        db.delete_wallpaper_profile(added.id).unwrap();
        assert_eq!(db.list_wallpaper_profiles().unwrap().len(), 3);
        assert!(db.delete_wallpaper_profile(added.id).is_err());

        // Lifestyle recommendations upsert & list (with tips + evidence round-trip)
        let recs = vec![
            LifestyleRecommendation {
                id: 0,
                city_id,
                category: "clothing".to_string(),
                score: 84,
                level: "舒适".to_string(),
                title: "轻薄长袖 + 外套".to_string(),
                summary: "昼夜温差较大，建议洋葱式穿搭。".to_string(),
                tips: vec!["早晚备薄外套".to_string(), "午后可单穿衬衫".to_string()],
                ai_explanation: Some("结合体感温度 20°C 综合判断。".to_string()),
                evidence: vec![WeatherEvidence {
                    metric: "apparent_temperature".to_string(),
                    value: "20.1°C".to_string(),
                    impact: "positive".to_string(),
                }],
                data_source: "lifestyle_rule_engine".to_string(),
                computed_at: now_rfc3339(),
            },
            LifestyleRecommendation {
                id: 0,
                city_id,
                category: "commute".to_string(),
                score: 90,
                level: "极佳".to_string(),
                title: "通勤畅行".to_string(),
                summary: "无明显降水与大风，能见度良好。".to_string(),
                tips: vec!["骑行或步行均适宜".to_string()],
                ai_explanation: None,
                evidence: vec![],
                data_source: "lifestyle_rule_engine".to_string(),
                computed_at: now_rfc3339(),
            },
        ];

        let saved = db.upsert_lifestyle_recommendations(city_id, &recs).unwrap();
        assert_eq!(saved.len(), 2);
        assert_eq!(saved[0].category, "clothing");
        assert_eq!(saved[0].tips.len(), 2);
        assert_eq!(saved[0].evidence.len(), 1);
        assert_eq!(saved[0].evidence[0].metric, "apparent_temperature");

        // Upsert updates existing category
        let mut updated_clothing = recs[0].clone();
        updated_clothing.score = 72;
        updated_clothing.tips = vec!["注意防风".to_string()];
        let refreshed = db
            .upsert_lifestyle_recommendations(city_id, &[updated_clothing])
            .unwrap();
        assert_eq!(refreshed.len(), 2);
        let listed = db.list_lifestyle_recommendations(city_id).unwrap();
        assert_eq!(listed[0].score, 72);
        assert_eq!(listed[0].tips, vec!["注意防风".to_string()]);
    }

    #[test]
    fn test_ai_contexts_logs_time_machine_and_annual_reports() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("timemachine.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;
        let conv = db.create_ai_conversation("Copilot 测试", Some(city_id)).unwrap();

        let ctx_id = db
            .insert_ai_context(
                Some(conv.id),
                Some(city_id),
                "copilot_snapshot",
                "{\"temp\":22.5}",
            )
            .unwrap();
        assert!(ctx_id > 0);

        let log = db
            .insert_ai_action_log(
                Some(conv.id),
                Some(city_id),
                "commute_briefing",
                "local_rule_engine",
                "success",
                14,
                "生成早高峰通勤简报",
            )
            .unwrap();
        assert!(log.id > 0);
        assert_eq!(log.latency_ms, 14);
        let logs = db.list_ai_action_logs(10).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].intent, "commute_briefing");

        // Timeline snapshots
        let snapshots = vec![
            TimelineSnapshot {
                id: 0,
                city_id,
                snapshot_date: "2026-05-01".to_string(),
                source_kind: "historical_reanalysis".to_string(),
                source_label: "ERA5 再分析".to_string(),
                temp_max: Some(25.2),
                temp_min: Some(14.1),
                temp_mean: Some(19.6),
                precipitation_sum: Some(0.0),
                wind_speed_max: Some(18.0),
                weather_code: Some(1),
                data_source: "open_meteo_historical_reanalysis".to_string(),
                recorded_at: now_rfc3339(),
            },
            TimelineSnapshot {
                id: 0,
                city_id,
                snapshot_date: "2026-05-02".to_string(),
                source_kind: "local_record".to_string(),
                source_label: "本地运行采集".to_string(),
                temp_max: Some(23.0),
                temp_min: Some(13.5),
                temp_mean: Some(18.2),
                precipitation_sum: Some(4.6),
                wind_speed_max: Some(21.5),
                weather_code: Some(61),
                data_source: "local_runtime_cache".to_string(),
                recorded_at: now_rfc3339(),
            },
        ];
        db.upsert_timeline_snapshots(&snapshots).unwrap();
        let listed = db
            .list_timeline_snapshots(city_id, "2026-05-01", "2026-05-02")
            .unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].source_label, "ERA5 再分析");
        assert_eq!(listed[1].source_label, "本地运行采集");

        // Annual weather report upsert & get
        assert!(db.get_annual_weather_report(city_id, 2025).unwrap().is_none());
        let report = AnnualWeatherReport {
            city_id,
            city_name: "北京".to_string(),
            year: 2025,
            days_analyzed: 365,
            avg_temp_mean: 13.4,
            hottest_day: Some("2025-07-18".to_string()),
            hottest_temp: Some(39.1),
            coldest_day: Some("2025-01-12".to_string()),
            coldest_temp: Some(-12.3),
            wettest_day: Some("2025-08-03".to_string()),
            wettest_precip_mm: Some(68.4),
            windiest_day: Some("2025-04-09".to_string()),
            windiest_speed_kmh: Some(54.0),
            total_precip_mm: 590.5,
            sunny_days: 192,
            cloudy_days: 101,
            rainy_days: 64,
            snowy_days: 8,
            monthly_stats: vec![MonthlyClimateStat {
                month: 1,
                label: "1月".to_string(),
                avg_temp_max: 2.1,
                avg_temp_min: -7.4,
                avg_temp_mean: -2.6,
                total_precip_mm: 3.2,
                rainy_days: 2,
            }],
            wrapped_poster: WrappedPosterData {
                city_name: "北京".to_string(),
                year: 2025,
                persona_title: "晴朗追光者".to_string(),
                persona_subtitle: "全年超过半数为晴好天气".to_string(),
                accent_gradient: "linear-gradient(135deg, #0ea5e9, #f59e0b)".to_string(),
                highlights: vec!["最热日 39.1°C".to_string()],
                data_source_badge: "Open-Meteo ERA5 Reanalysis".to_string(),
            },
            data_source: "open_meteo_historical_reanalysis".to_string(),
            disclaimer: "基于历史再分析数据统计".to_string(),
            generated_at: now_rfc3339(),
        };
        db.upsert_annual_weather_report(&report).unwrap();

        let fetched = db.get_annual_weather_report(city_id, 2025).unwrap().unwrap();
        assert_eq!(fetched.days_analyzed, 365);
        assert_eq!(fetched.wrapped_poster.persona_title, "晴朗追光者");
        assert_eq!(fetched.monthly_stats.len(), 1);
    }

    #[test]
    fn test_calendar_sources_events_and_weather_links() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("calendar.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        let local = db.get_or_create_local_calendar_source().unwrap();
        assert_eq!(local.provider, "local");

        let ics = db
            .add_calendar_source(&NewCalendarSourceInput {
                name: "团队户外活动 ICS".to_string(),
                provider: "ics".to_string(),
                source_url: Some("https://example.com/team.ics".to_string()),
            })
            .unwrap();
        assert_eq!(ics.access_scope, "read_only");
        assert_eq!(ics.auth_status, "connected");
        assert!(db.get_calendar_source(ics.id).unwrap().is_some());

        let revoked = db
            .update_calendar_source_status(ics.id, "revoked", None, Some("用户已撤销"), true)
            .unwrap();
        assert_eq!(revoked.auth_status, "revoked");
        assert!(revoked.source_url.is_none());
        assert_eq!(revoked.last_error.as_deref(), Some("用户已撤销"));

        let event_id = db
            .upsert_calendar_event(
                local.id,
                "evt-outdoor-1",
                &NewCalendarEventInput {
                    title: "奥森晨跑".to_string(),
                    description: Some("10 公里配速跑".to_string()),
                    location: Some("奥林匹克森林公园".to_string()),
                    start_at: "2026-07-15T06:30:00+08:00".to_string(),
                    end_at: "2026-07-15T08:00:00+08:00".to_string(),
                    timezone: Some("Asia/Shanghai".to_string()),
                    all_day: Some(false),
                    city_id: Some(city_id),
                },
                "calendar_service",
            )
            .unwrap();

        // Upserting same (source_id, external_uid) returns identical id
        let event_id2 = db
            .upsert_calendar_event(
                local.id,
                "evt-outdoor-1",
                &NewCalendarEventInput {
                    title: "奥森晨跑 (更新)".to_string(),
                    description: Some("12 公里长距离".to_string()),
                    location: Some("奥林匹克森林公园".to_string()),
                    start_at: "2026-07-15T06:30:00+08:00".to_string(),
                    end_at: "2026-07-15T08:30:00+08:00".to_string(),
                    timezone: Some("Asia/Shanghai".to_string()),
                    all_day: Some(false),
                    city_id: Some(city_id),
                },
                "calendar_service",
            )
            .unwrap();
        assert_eq!(event_id, event_id2);

        db.upsert_calendar_weather_link(&CalendarWeatherLink {
            event_id,
            city_id: Some(city_id),
            risk_level: "medium".to_string(),
            summary: "可能有短时阵雨".to_string(),
            temp_expected: Some(24.5),
            precip_probability: Some(55.0),
            wind_speed: Some(14.0),
            weather_code: Some(61),
            data_source: "open_meteo_forecast".to_string(),
            evaluated_at: now_rfc3339(),
        })
        .unwrap();

        let range_events = db
            .list_calendar_events_in_range("2026-07-15", "2026-07-15")
            .unwrap();
        assert_eq!(range_events.len(), 1);
        assert_eq!(range_events[0].title, "奥森晨跑 (更新)");
        assert_eq!(range_events[0].source_name, "本地天气日程");
        let link = range_events[0].weather_link.as_ref().unwrap();
        assert_eq!(link.risk_level, "medium");
        assert_eq!(link.precip_probability, Some(55.0));

        db.delete_calendar_event(event_id).unwrap();
        assert!(db
            .list_calendar_events_in_range("2026-07-15", "2026-07-15")
            .unwrap()
            .is_empty());

        db.delete_calendar_source(ics.id).unwrap();
        assert!(db.get_calendar_source(ics.id).unwrap().is_none());
    }

    #[test]
    fn test_confidence_engine_tables() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("confidence.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        db.upsert_data_source_status(&DataSourceStatusRecord {
            source_id: "open_meteo_ecmwf".to_string(),
            display_name: "ECMWF IFS".to_string(),
            model_version: "IFS 0.25°".to_string(),
            status: "healthy".to_string(),
            last_success_at: Some("2026-07-10T06:00:00Z".to_string()),
            last_attempt_at: Some("2026-07-10T06:00:00Z".to_string()),
            latency_ms: Some(180),
            data_delay_seconds: Some(300),
            last_error: None,
            updated_at: now_rfc3339(),
        })
        .unwrap();

        // Degraded update with last_success_at = None preserves prior last_success_at
        db.upsert_data_source_status(&DataSourceStatusRecord {
            source_id: "open_meteo_ecmwf".to_string(),
            display_name: "ECMWF IFS".to_string(),
            model_version: "IFS 0.25°".to_string(),
            status: "degraded".to_string(),
            last_success_at: None,
            last_attempt_at: Some("2026-07-10T06:15:00Z".to_string()),
            latency_ms: Some(2500),
            data_delay_seconds: Some(900),
            last_error: Some("timeout".to_string()),
            updated_at: now_rfc3339(),
        })
        .unwrap();

        let statuses = db.list_data_source_statuses().unwrap();
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].status, "degraded");
        assert_eq!(
            statuses[0].last_success_at.as_deref(),
            Some("2026-07-10T06:00:00Z")
        );

        // Forecast runs & verification lifecycle
        db.record_forecast_run(
            city_id,
            "ecmwf_ifs025",
            "2026-07-08T00:00:00Z",
            "2026-07-09",
            Some(32.0),
            Some(22.0),
            Some(3.5),
            Some(40.0),
            Some(16.0),
            "open_meteo_forecast",
        )
        .unwrap();

        let runs = db
            .list_forecast_runs_for_city(city_id, "2026-07-08", "2026-07-10")
            .unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].source_kind, "historical_forecast");
        assert_eq!(runs[0].temp_mean, Some(27.0));

        let unverified = db
            .list_unverified_forecast_runs(city_id, "2026-07-10")
            .unwrap();
        assert_eq!(unverified.len(), 1);
        assert_eq!(unverified[0].0, "ecmwf_ifs025");
        assert_eq!(unverified[0].2, "2026-07-09");

        db.upsert_forecast_verification(&ForecastVerificationRecord {
            id: 0,
            city_id,
            model_name: "ecmwf_ifs025".to_string(),
            target_date: "2026-07-09".to_string(),
            lead_days: 1,
            predicted_temp_max: Some(32.0),
            observed_temp_max: Some(31.2),
            temp_max_abs_error: Some(0.8),
            predicted_temp_min: Some(22.0),
            observed_temp_min: Some(21.5),
            temp_min_abs_error: Some(0.5),
            predicted_precip_sum: Some(3.5),
            observed_precip_sum: Some(2.0),
            precip_abs_error: Some(1.5),
            observation_source: "open_meteo_historical_reanalysis".to_string(),
            verified_at: now_rfc3339(),
        })
        .unwrap();

        assert!(db
            .list_unverified_forecast_runs(city_id, "2026-07-10")
            .unwrap()
            .is_empty());

        let verifications = db.list_forecast_verifications(city_id, 10).unwrap();
        assert_eq!(verifications.len(), 1);
        assert_eq!(verifications[0].temp_max_abs_error, Some(0.8));
    }

    #[test]
    fn test_automation_rules_versioning_dedup_and_executions() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("automation.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        // Disallowed action rejected
        let bad_rule = AutomationRuleInput {
            id: None,
            name: "危险测试".to_string(),
            description: "".to_string(),
            enabled: true,
            trigger: AutomationTrigger {
                kind: "temperature".to_string(),
                operator: "gt".to_string(),
                threshold: Some(30.0),
                value_text: None,
            },
            conditions: vec![],
            actions: vec![AutomationAction {
                kind: "exec_shell".to_string(),
                title: None,
                message: None,
                theme_slug: None,
                sound_kind: None,
            }],
            cooldown_minutes: 30,
            max_retries: 1,
        };
        assert!(db.save_automation_rule(&bad_rule).is_err());

        // Create valid rule
        let created = db
            .save_automation_rule(&AutomationRuleInput {
                id: None,
                name: "大风提醒".to_string(),
                description: "风速大于 40 km/h 提醒".to_string(),
                enabled: true,
                trigger: AutomationTrigger {
                    kind: "wind_speed".to_string(),
                    operator: "gte".to_string(),
                    threshold: Some(40.0),
                    value_text: None,
                },
                conditions: vec![AutomationCondition {
                    kind: "city".to_string(),
                    logic: "and".to_string(),
                    city_id: Some(city_id),
                    start_hour: None,
                    end_hour: None,
                    min_value: None,
                    max_value: None,
                    weather_scene: None,
                }],
                actions: vec![AutomationAction {
                    kind: "windows_notification".to_string(),
                    title: Some("大风提醒".to_string()),
                    message: Some("注意关好门窗".to_string()),
                    theme_slug: None,
                    sound_kind: None,
                }],
                cooldown_minutes: 60,
                max_retries: 2,
            })
            .unwrap();
        assert_eq!(created.rule_version, 1);
        assert!(created.enabled);

        // Update increments rule_version
        let updated = db
            .save_automation_rule(&AutomationRuleInput {
                id: Some(created.id),
                name: "强风提醒".to_string(),
                description: "风速大于 45 km/h 提醒".to_string(),
                enabled: true,
                trigger: AutomationTrigger {
                    kind: "wind_speed".to_string(),
                    operator: "gte".to_string(),
                    threshold: Some(45.0),
                    value_text: None,
                },
                conditions: created.conditions.clone(),
                actions: created.actions.clone(),
                cooldown_minutes: 45,
                max_retries: 1,
            })
            .unwrap();
        assert_eq!(updated.rule_version, 2);
        assert_eq!(updated.name, "强风提醒");

        // Toggle & trigger mark
        let disabled = db.toggle_automation_rule(created.id, false).unwrap();
        assert!(!disabled.enabled);
        let ts = now_rfc3339();
        db.mark_automation_rule_triggered(created.id, &ts).unwrap();
        let fetched = db.get_automation_rule(created.id).unwrap().unwrap();
        assert_eq!(fetched.last_triggered_at.as_deref(), Some(ts.as_str()));

        // Dedup check: test execution does NOT trigger cooldown; real success DOES
        assert!(!db
            .has_recent_automation_dedup(created.id, "wind:1:2026-07-10", 60)
            .unwrap());

        db.insert_automation_execution(&AutomationExecution {
            id: 0,
            rule_id: created.id,
            rule_version: 2,
            city_id: Some(city_id),
            event_id: Some("evt-test".to_string()),
            dedup_key: "wind:1:2026-07-10".to_string(),
            is_test: true,
            attempt: 1,
            status: "success".to_string(),
            trigger_summary: "dry run".to_string(),
            actions_executed: vec!["windows_notification".to_string()],
            error_message: None,
            executed_at: now_rfc3339(),
        })
        .unwrap();
        assert!(!db
            .has_recent_automation_dedup(created.id, "wind:1:2026-07-10", 60)
            .unwrap());

        let exec = db
            .insert_automation_execution(&AutomationExecution {
                id: 0,
                rule_id: created.id,
                rule_version: 2,
                city_id: Some(city_id),
                event_id: Some("evt-real".to_string()),
                dedup_key: "wind:1:2026-07-10".to_string(),
                is_test: false,
                attempt: 1,
                status: "success".to_string(),
                trigger_summary: "wind=48km/h".to_string(),
                actions_executed: vec!["windows_notification".to_string()],
                error_message: None,
                executed_at: now_rfc3339(),
            })
            .unwrap();
        assert!(exec.id > 0);
        assert!(db
            .has_recent_automation_dedup(created.id, "wind:1:2026-07-10", 60)
            .unwrap());

        let executions = db.list_automation_executions(10).unwrap();
        assert_eq!(executions.len(), 2);

        db.delete_automation_rule(created.id).unwrap();
        assert!(db.get_automation_rule(created.id).unwrap().is_none());
        assert!(db.list_automation_executions(10).unwrap().is_empty());
    }

    #[test]
    fn test_travel_planner_crud_and_snapshots() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("travel.db"), false).unwrap();

        // Add another city just to ensure foreign keys / unrelated tables stay happy
        let _ = db
            .add_city(&NewCityInput {
                name: "Kyoto".to_string(),
                local_name: Some("京都".to_string()),
                country: "Japan".to_string(),
                country_code: "JP".to_string(),
                admin1: "Kyoto".to_string(),
                latitude: 35.0116,
                longitude: 135.7681,
                timezone: "Asia/Tokyo".to_string(),
                is_default: Some(false),
                is_auto_located: Some(false),
            })
            .unwrap();

        let plan = db
            .create_travel_plan(&NewTravelPlanInput {
                title: "关西秋日之旅".to_string(),
                notes: Some("赏枫与美食".to_string()),
                start_date: "2026-11-10".to_string(),
                end_date: "2026-11-16".to_string(),
            })
            .unwrap();
        assert_eq!(plan.status, "planning");
        assert!(plan.destinations.is_empty());

        let d1 = db
            .add_travel_destination(&NewTravelDestinationInput {
                plan_id: plan.id,
                city_name: "京都".to_string(),
                country: "Japan".to_string(),
                admin1: "Kyoto".to_string(),
                latitude: 35.0116,
                longitude: 135.7681,
                timezone: "Asia/Tokyo".to_string(),
                arrival_date: "2026-11-10".to_string(),
                departure_date: "2026-11-13".to_string(),
                notes: Some("清水寺与岚山".to_string()),
            })
            .unwrap();
        let d2 = db
            .add_travel_destination(&NewTravelDestinationInput {
                plan_id: plan.id,
                city_name: "大阪".to_string(),
                country: "Japan".to_string(),
                admin1: "Osaka".to_string(),
                latitude: 34.6937,
                longitude: 135.5023,
                timezone: "Asia/Tokyo".to_string(),
                arrival_date: "2026-11-13".to_string(),
                departure_date: "2026-11-16".to_string(),
                notes: None,
            })
            .unwrap();
        assert_eq!(d1.sort_order, 0);
        assert_eq!(d2.sort_order, 1);

        db.upsert_travel_weather_snapshot(&TravelWeatherSnapshot {
            destination_id: d1.id,
            data_source: "historical_climate_statistical_reference".to_string(),
            is_climate_estimate: true,
            weather_score: 86,
            avg_temp_max: Some(17.5),
            avg_temp_min: Some(8.2),
            total_precip_mm: Some(12.0),
            rainy_days: 1,
            max_wind_kmh: Some(19.0),
            summary: "秋高气爽，昼夜温差明显。".to_string(),
            packing: vec!["风衣".to_string(), "折叠伞".to_string()],
            activities: vec!["岚山红叶徒步".to_string()],
            daily: vec![TravelDailyPreview {
                date: "2026-11-10".to_string(),
                temp_max: Some(18.0),
                temp_min: Some(8.5),
                precip_mm: Some(0.0),
                wind_max: Some(15.0),
                weather_code: Some(1),
            }],
            disclaimer: Some("基于历史气候统计参考".to_string()),
            evaluated_at: now_rfc3339(),
        })
        .unwrap();

        let loaded = db.get_travel_plan(plan.id).unwrap().unwrap();
        assert_eq!(loaded.destinations.len(), 2);
        let snap = loaded.destinations[0].weather.as_ref().unwrap();
        assert!(snap.is_climate_estimate);
        assert_eq!(snap.weather_score, 86);
        assert_eq!(snap.packing, vec!["风衣".to_string(), "折叠伞".to_string()]);
        assert_eq!(snap.daily.len(), 1);
        assert!(loaded.destinations[1].weather.is_none());

        assert_eq!(db.list_travel_plans().unwrap().len(), 1);

        db.delete_travel_destination(d2.id).unwrap();
        assert_eq!(
            db.get_travel_plan(plan.id).unwrap().unwrap().destinations.len(),
            1
        );

        db.delete_travel_plan(plan.id).unwrap();
        assert!(db.get_travel_plan(plan.id).unwrap().is_none());
        assert!(db.list_travel_plans().unwrap().is_empty());
    }
}
