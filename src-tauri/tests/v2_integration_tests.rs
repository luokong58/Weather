use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{Duration as ChronoDuration, NaiveDate, Utc};
use rusqlite::{params, Connection};
use serde_json::json;
use tempfile::tempdir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use weather_lib::database::Database;
use weather_lib::error::{AppError, AppResult};
use weather_lib::models::{
    AirQualityData, AutomationAction, AutomationCondition, AutomationRule, AutomationRuleInput,
    AutomationTrigger, CalendarEventItem, CalendarSource, CalendarWeatherLink, City,
    CurrentWeather, DailyForecastPoint, DataSourceStatusRecord, HistoricalWeatherDay,
    HourlyForecastPoint, LocalWeatherRecord, NewTravelPlanInput, TimelineSnapshot,
    TravelDestination, WallpaperConfigPatch, WallpaperProfile, WeatherAlert, WeatherBundle,
};
use weather_lib::providers::mock::{MockWeatherProvider, MOCK_DATA_SOURCE, MOCK_WARNING_BANNER};
use weather_lib::providers::open_meteo::OpenMeteoProvider;
use weather_lib::services::ai_copilot::{build_copilot_briefing, generate_proactive_insights};
use weather_lib::services::automation_engine::{
    compute_dedup_key, evaluate_rule, execute_rule_with_retry, is_rule_in_cooldown,
    validate_rule_input, AutomationActionExecutor, AutomationEvalContext,
    SECURITY_REJECT_ACTION_MSG,
};
use weather_lib::services::calendar_service::{
    parse_ics, validate_source_for_sync, CalendarService, INVALID_ICS_ERROR, REVOKED_SOURCE_ERROR,
};
use weather_lib::services::confidence_engine::{
    assemble_confidence_report, verify_forecasts_against_observations, ConfidenceEngine,
    SCIENTIFIC_DISCLAIMER,
};
use weather_lib::services::event_bus::{WeatherEventBus, EVENT_SCHEMA_VERSION};
use weather_lib::services::lifestyle_engine::{
    compute_lifestyle_recommendations, ALL_LIFESTYLE_CATEGORIES, LIFESTYLE_DATA_SOURCE,
};
use weather_lib::services::time_machine::{
    build_timeline_response, compute_annual_report, resolve_annual_date_bounds,
    HISTORICAL_DATA_SOURCE, SOURCE_KIND_FORECAST_ARCHIVE, SOURCE_KIND_LOCAL_RECORD,
    SOURCE_KIND_REANALYSIS,
};
use weather_lib::services::travel_planner::{
    evaluate_destination_weather_at, score_and_advise_destination, CLIMATE_ESTIMATE_DISCLAIMER,
    DATA_SOURCE_FORECAST_16D, DATA_SOURCE_HISTORICAL_CLIMATE,
};
use weather_lib::services::wallpaper_manager::{WallpaperManager, WallpaperSystemAdapter};

const MIGRATION_001_SQL: &str = include_str!("../migrations/001_init.sql");

fn sample_city(id: i64, name: &str, local_name: &str, lat: f64, lon: f64, tz: &str) -> City {
    let now = Utc::now().to_rfc3339();
    City {
        id,
        name: name.to_string(),
        local_name: Some(local_name.to_string()),
        country: "中国".to_string(),
        country_code: "CN".to_string(),
        admin1: name.to_string(),
        latitude: lat,
        longitude: lon,
        timezone: tz.to_string(),
        is_default: id == 1,
        sort_order: 0,
        is_auto_located: false,
        created_at: now.clone(),
        updated_at: now,
    }
}

fn sample_rich_weather_bundle(city: City) -> WeatherBundle {
    let current = CurrentWeather {
        time: "2026-06-15T10:00".to_string(),
        temperature_2m: 24.5,
        apparent_temperature: 25.2,
        relative_humidity_2m: 68.0,
        precipitation: 0.0,
        rain: 0.0,
        showers: 0.0,
        snowfall: 0.0,
        weather_code: 2,
        cloud_cover: 48.0,
        pressure_msl: 1011.5,
        wind_speed_10m: 16.0,
        wind_direction_10m: 185.0,
        wind_gusts_10m: 26.0,
        visibility: Some(12000.0),
        uv_index: Some(6.8),
        is_day: true,
    };

    let hourly: Vec<HourlyForecastPoint> = (0..24)
        .map(|offset| {
            let hour = (10 + offset) % 24;
            let day = if 10 + offset >= 24 {
                "2026-06-16"
            } else {
                "2026-06-15"
            };
            let rain_prob = if offset == 4 {
                82.0
            } else if offset == 5 {
                68.0
            } else {
                20.0
            };
            let precip = if offset == 4 { 3.6 } else { 0.0 };
            HourlyForecastPoint {
                time: format!("{day}T{hour:02}:00"),
                temperature_2m: 24.5 + ((offset as f64 - 4.0) / 5.0).cos() * 4.0,
                apparent_temperature: Some(25.0 + ((offset as f64 - 4.0) / 5.0).cos() * 4.0),
                precipitation_probability: Some(rain_prob),
                precipitation: Some(precip),
                weather_code: if offset == 4 { 63 } else { 2 },
                wind_speed_10m: Some(16.0 + (offset % 4) as f64 * 2.0),
                wind_direction_10m: Some(185.0),
                relative_humidity_2m: Some(68.0),
                uv_index: Some(if (9..=16).contains(&hour) { 6.8 } else { 0.0 }),
                visibility: Some(12000.0),
                is_day: (6..=19).contains(&hour),
            }
        })
        .collect();

    let daily = vec![
        DailyForecastPoint {
            date: "2026-06-15".to_string(),
            weather_code: 63,
            temperature_2m_max: 29.8,
            temperature_2m_min: 17.2, // 12.6°C diurnal spread (>= 10°C)
            sunrise: Some("2026-06-15T04:46".to_string()),
            sunset: Some("2026-06-15T19:45".to_string()),
            uv_index_max: Some(7.5),
            precipitation_sum: Some(6.4),
            precipitation_probability_max: Some(82.0),
            wind_speed_10m_max: Some(28.0),
            wind_direction_10m_dominant: Some(185.0),
        },
        DailyForecastPoint {
            date: "2026-06-16".to_string(),
            weather_code: 0,
            temperature_2m_max: 28.0,
            temperature_2m_min: 18.0,
            sunrise: Some("2026-06-16T04:46".to_string()),
            sunset: Some("2026-06-16T19:46".to_string()),
            uv_index_max: Some(7.8),
            precipitation_sum: Some(0.0),
            precipitation_probability_max: Some(10.0),
            wind_speed_10m_max: Some(15.0),
            wind_direction_10m_dominant: Some(170.0),
        },
    ];

    WeatherBundle {
        timezone: city.timezone.clone(),
        utc_offset_seconds: 28800,
        city,
        current,
        hourly,
        daily,
        air_quality: Some(AirQualityData {
            time: "2026-06-15T10:00".to_string(),
            european_aqi: Some(62.0),
            us_aqi: Some(118.0),
            pm2_5: Some(42.5),
            pm10: Some(68.0),
            carbon_monoxide: Some(420.0),
            nitrogen_dioxide: Some(24.0),
            ozone: Some(78.0),
            uv_index: Some(6.8),
            data_source: "open_meteo_air_quality".to_string(),
        }),
        data_source: "open_meteo_forecast".to_string(),
        from_cache: false,
        is_stale: false,
        fetched_at: "2026-06-15T02:00:00Z".to_string(),
        warning_message: None,
    }
}

// ============================================================================
// 1. v1.0.0 -> v1.5.0 -> v2.0.0 SQLite Migration + Backup/Restore Roundtrip
// ============================================================================

#[test]
fn test_v1_to_v2_to_v3_sqlite_migration_preserves_data_and_backup_restore() {
    let dir = tempdir().expect("create tempdir");
    let db_path = dir.path().join("weather_v1_upgrade.sqlite");
    let backup_path = dir.path().join("backups").join("v3_backup.sqlite");

    // Step 1: Manually build a genuine v1.0.0 SQLite DB using 001_init.sql
    {
        let conn = Connection::open(&db_path).expect("open raw v1 sqlite");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("enable foreign_keys");
        conn.execute_batch(MIGRATION_001_SQL)
            .expect("apply 001_init.sql");
        conn.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, '001_init', '2026-01-01T00:00:00Z')",
            [],
        )
        .expect("record v1 schema migration");

        // Insert custom v1 city (Hangzhou) + mark cities_seeded = 1
        conn.execute(
            "INSERT INTO cities (
                name, local_name, country, country_code, admin1,
                latitude, longitude, timezone, is_default, sort_order,
                is_auto_located, created_at, updated_at
            ) VALUES (
                'Hangzhou', '杭州', '中国', 'CN', 'Zhejiang',
                30.2741, 120.1551, 'Asia/Shanghai', 1, 0,
                0, '2026-01-10T08:00:00Z', '2026-01-10T08:00:00Z'
            )",
            [],
        )
        .expect("insert v1 custom city");

        // Insert custom v1 user_settings
        for (k, v) in [
            ("cities_seeded", "1"),
            ("temperature_unit", "fahrenheit"),
            ("wind_speed_unit", "mph"),
            ("widget_opacity", "0.81"),
            ("ai_model", "v1-custom-model"),
            ("auto_refresh_minutes", "30"),
        ] {
            conn.execute(
                "INSERT INTO user_settings (key, value, updated_at) VALUES (?1, ?2, '2026-01-10T08:00:00Z')",
                params![k, v],
            )
            .expect("insert v1 setting");
        }

        // Insert a v1 AI conversation + message to verify v1 table preservation
        conn.execute(
            "INSERT INTO ai_conversations (title, city_id, created_at, updated_at)
             VALUES ('v1 杭州西湖出行咨询', 1, '2026-01-11T09:00:00Z', '2026-01-11T09:05:00Z')",
            [],
        )
        .expect("insert v1 conversation");
        let conv_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO ai_messages (conversation_id, role, content, mode, created_at)
             VALUES (?1, 'user', '西湖明天适合骑行吗？', 'local_rule_engine', '2026-01-11T09:01:00Z')",
            params![conv_id],
        )
        .expect("insert v1 message");
    }

    // Step 2: Open via Database::open_at -> automatically applies migrations 2 & 3 + v2 seeds
    let db = Database::open_at(db_path.clone(), true).expect("open & migrate v1 -> v3 DB");

    let info = db.get_database_info().expect("get database info");
    assert_eq!(info.schema_version, 3, "schema_version must advance to 3");
    assert_eq!(info.city_count, 1, "must keep v1 custom city without re-seeding");

    // Verify all v1 custom data was preserved verbatim
    let cities = db.list_cities().expect("list cities after migration");
    assert_eq!(cities.len(), 1);
    assert_eq!(cities[0].name, "Hangzhou");
    assert_eq!(cities[0].local_name.as_deref(), Some("杭州"));
    assert!(cities[0].is_default);

    let settings = db.get_settings().expect("get settings after migration");
    assert_eq!(settings.temperature_unit, "fahrenheit");
    assert_eq!(settings.wind_speed_unit, "mph");
    assert!((settings.widget_opacity - 0.81).abs() < 1e-6);
    assert_eq!(settings.ai_model, "v1-custom-model");
    assert_eq!(settings.auto_refresh_minutes, 30);

    let convs = db.list_ai_conversations().expect("list v1 conversations");
    assert_eq!(convs.len(), 1);
    assert_eq!(convs[0].title, "v1 杭州西湖出行咨询");
    let msgs = db.list_ai_messages(convs[0].id).expect("list v1 messages");
    assert_eq!(msgs.len(), 1);
    assert_eq!(msgs[0].content, "西湖明天适合骑行吗？");

    // Verify all new v1.5.0 & v2.0.0 tables exist in sqlite_master
    let expected_new_tables = [
        // Migration 002 (12 tables)
        "desktop_themes",
        "lifestyle_recommendations",
        "timeline_snapshots",
        "annual_weather_reports",
        "calendar_sources",
        "calendar_events",
        "calendar_weather_links",
        "ai_contexts",
        "ai_action_logs",
        "forecast_runs",
        "forecast_verifications",
        "data_source_status",
        // Migration 003 (7 tables -> 19 total new tables across 002+003)
        "wallpaper_profiles",
        "automation_rules",
        "automation_executions",
        "travel_plans",
        "travel_destinations",
        "travel_weather_snapshots",
        "weather_events_log",
    ];
    assert!(expected_new_tables.len() >= 18);

    {
        let inspect_conn = Connection::open(&db_path).expect("inspect sqlite_master");
        let mut stmt = inspect_conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .expect("prepare sqlite_master query");
        let existing_tables: HashSet<String> = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query table names")
            .filter_map(Result::ok)
            .collect();

        for table in expected_new_tables {
            assert!(
                existing_tables.contains(table),
                "migrated v3 DB must contain table `{table}`"
            );
        }
    }

    // Verify v2 default seeding succeeded cleanly
    assert_eq!(db.list_desktop_themes().expect("themes").len(), 6);
    assert_eq!(db.list_wallpaper_profiles().expect("wallpapers").len(), 3);
    assert!(!db.list_calendar_sources().expect("calendar sources").is_empty());
    let starter_rules = db.list_automation_rules().expect("starter rules");
    assert_eq!(starter_rules.len(), 2);
    assert!(
        starter_rules.iter().all(|r| !r.enabled),
        "starter automation rules must be disabled by default"
    );

    // Step 3: Add v2 data, perform online backup, mutate live DB, restore, and verify roundtrip
    let plan = db
        .create_travel_plan(&NewTravelPlanInput {
            title: "关西秋季之旅".to_string(),
            notes: Some("备份恢复验证计划".to_string()),
            start_date: "2026-10-10".to_string(),
            end_date: "2026-10-15".to_string(),
        })
        .expect("create travel plan");

    db.backup_to(&backup_path).expect("backup v3 DB");
    assert!(backup_path.exists());

    // Mutate live DB after backup
    db.delete_travel_plan(plan.id)
        .expect("delete travel plan before restore");
    let mut mutated_settings = db.get_settings().expect("get settings");
    mutated_settings.temperature_unit = "celsius".to_string();
    mutated_settings.ai_model = "temporary-mutated".to_string();
    db.save_settings(&mutated_settings)
        .expect("save mutated settings");
    assert!(db.list_travel_plans().expect("plans").is_empty());

    // Restore from backup and verify both v1 and v2 data are recovered
    let restored_info = db
        .restore_from(&backup_path)
        .expect("restore v3 DB from backup");
    assert_eq!(restored_info.schema_version, 3);
    assert_eq!(restored_info.city_count, 1);

    let restored_settings = db.get_settings().expect("get restored settings");
    assert_eq!(restored_settings.temperature_unit, "fahrenheit");
    assert_eq!(restored_settings.ai_model, "v1-custom-model");

    let restored_cities = db.list_cities().expect("get restored cities");
    assert_eq!(restored_cities[0].name, "Hangzhou");

    let restored_plans = db.list_travel_plans().expect("get restored travel plans");
    assert_eq!(restored_plans.len(), 1);
    assert_eq!(restored_plans[0].title, "关西秋季之旅");
}

// ============================================================================
// 2. Event Bus Unified Schema v2.0, Deduplication & SQLite Audit Log
// ============================================================================

#[test]
fn test_event_bus_unified_schema_dedup_and_sqlite_audit() {
    let dir = tempdir().expect("create tempdir");
    let db = Arc::new(Database::open_at(dir.path().join("event_bus.sqlite"), true).expect("open DB"));
    let bus = WeatherEventBus::with_dedup_window(Some(Arc::clone(&db)), Duration::from_secs(60));
    let mut rx = bus.subscribe();

    let published = bus
        .publish(
            "WeatherUpdated",
            Some(1),
            "open_meteo_forecast",
            json!({ "temperatureC": 21.4, "weatherCode": 2 }),
            Some("weather:1:2026-06-15T10:00"),
        )
        .expect("first event must be published");

    // Verify all 7 unified schema fields
    assert!(!published.event_id.is_empty(), "event_id must be non-empty");
    assert_eq!(published.event_type, "WeatherUpdated");
    assert_eq!(published.city_id, Some(1));
    assert!(
        chrono::DateTime::parse_from_rfc3339(&published.occurred_at).is_ok(),
        "occurred_at must be valid RFC3339"
    );
    assert_eq!(published.source, "open_meteo_forecast");
    assert_eq!(published.payload["temperatureC"], json!(21.4));
    assert_eq!(published.schema_version, EVENT_SCHEMA_VERSION);
    assert_eq!(published.schema_version, "2.0");

    // Duplicate key inside dedup window must be suppressed
    let duplicate = bus.publish(
        "WeatherUpdated",
        Some(1),
        "open_meteo_forecast",
        json!({ "temperatureC": 21.4, "weatherCode": 2 }),
        Some("weather:1:2026-06-15T10:00"),
    );
    assert!(
        duplicate.is_none(),
        "duplicate dedup_key inside window must be suppressed"
    );

    // Different dedup key must succeed
    let second = bus
        .publish(
            "AmbientThemeChanged",
            Some(1),
            "weather_ambient",
            json!({ "themeSlug": "weather-rain-slate" }),
            Some("ambient:1:weather-rain-slate"),
        )
        .expect("distinct dedup key must be accepted");
    assert_eq!(second.schema_version, "2.0");

    // Broadcast subscriber receives exactly the 2 accepted events in order
    let r1 = rx.try_recv().expect("receive first broadcast event");
    let r2 = rx.try_recv().expect("receive second broadcast event");
    assert_eq!(r1.event_id, published.event_id);
    assert_eq!(r2.event_id, second.event_id);
    assert!(
        rx.try_recv().is_err(),
        "suppressed duplicate must not be broadcast"
    );

    // Verify SQLite audit persistence & retrieval via both Database and EventBus
    let persisted = db
        .list_recent_weather_events(10)
        .expect("list persisted events");
    assert_eq!(persisted.len(), 2);
    assert!(persisted.iter().all(|e| e.schema_version == "2.0"));
    assert!(persisted.iter().any(|e| {
        e.event_id == published.event_id
            && e.event_type == "WeatherUpdated"
            && e.city_id == Some(1)
            && e.source == "open_meteo_forecast"
            && e.payload["weatherCode"] == json!(2)
    }));

    let from_bus = bus.recent_events(10);
    assert_eq!(from_bus.len(), 2);
}

// ============================================================================
// 3. MockWeatherProvider Explicit Labeling & Test Isolation
// ============================================================================

#[test]
fn test_mock_weather_provider_explicitly_labeled() {
    let provider = MockWeatherProvider::new();
    let city = sample_city(99, "Mockville", "模拟测试城", 39.9042, 116.4074, "Asia/Shanghai");

    let bundle = provider.build_mock_bundle(city, 22.5, 61);
    assert_eq!(bundle.data_source, "mock_weather_provider_test_only");
    assert_eq!(bundle.data_source, MOCK_DATA_SOURCE);

    let warning = bundle
        .warning_message
        .as_deref()
        .expect("MockWeatherProvider must always attach a warning banner");
    assert!(warning.contains("MOCK"), "warning banner must label MOCK");
    assert_eq!(warning, MOCK_WARNING_BANNER);

    let aq = bundle
        .air_quality
        .as_ref()
        .expect("mock bundle includes air quality");
    assert_eq!(aq.data_source, MOCK_DATA_SOURCE);
    assert_eq!(bundle.hourly.len(), 24);
    assert_eq!(bundle.daily.len(), 7);

    let history = provider.build_mock_history(7, 19.0);
    assert_eq!(history.len(), 7);
    assert!(
        history.iter().all(|d| d.data_source == MOCK_DATA_SOURCE),
        "every mock historical day must carry mock_weather_provider_test_only"
    );
}

// ============================================================================
// 4. Lifestyle Engine (All 6 Categories + >= 3 Evidence) & Copilot Insights
// ============================================================================

#[test]
fn test_lifestyle_engine_and_copilot_proactive_insights() {
    let dir = tempdir().expect("create tempdir");
    let db = Database::open_at(dir.path().join("lifestyle.sqlite"), true).expect("open DB");
    let db_city = db.list_cities().expect("seeded default city").remove(0);
    let bundle = sample_rich_weather_bundle(db_city.clone());

    let recs = compute_lifestyle_recommendations(&db_city, &bundle, "celsius", "kmh");
    assert_eq!(recs.len(), 6, "must compute all 6 lifestyle categories");

    let returned_categories: Vec<&str> = recs.iter().map(|r| r.category.as_str()).collect();
    assert_eq!(returned_categories, ALL_LIFESTYLE_CATEGORIES);

    for rec in &recs {
        assert!(
            (0..=100).contains(&rec.score),
            "category {} score {} out of range",
            rec.category,
            rec.score
        );
        assert_eq!(rec.data_source, LIFESTYLE_DATA_SOURCE);
        assert!(!rec.title.trim().is_empty());
        assert!(!rec.summary.trim().is_empty());
        assert!(!rec.tips.is_empty(), "category {} needs tips", rec.category);
        assert!(
            rec.evidence.len() >= 3,
            "category {} must have >= 3 traceable weather evidence items, got {}",
            rec.category,
            rec.evidence.len()
        );
        for ev in &rec.evidence {
            assert!(!ev.metric.trim().is_empty());
            assert!(!ev.value.trim().is_empty());
            assert!(!ev.impact.trim().is_empty());
        }
    }

    // Verify persistence roundtrip of lifestyle recommendations in SQLite
    db.upsert_lifestyle_recommendations(db_city.id, &recs)
        .expect("persist lifestyle recommendations");
    let stored = db
        .list_lifestyle_recommendations(db_city.id)
        .expect("read persisted lifestyle recommendations");
    assert_eq!(stored.len(), 6);
    assert!(stored.iter().all(|r| r.evidence.len() >= 3));

    // Build grounded Copilot proactive insights with active alert + high-risk calendar event
    let active_alert = WeatherAlert {
        id: 1,
        alert_uid: "alert-bj-storm-1".to_string(),
        city_id: db_city.id,
        provider: "cma".to_string(),
        severity: "Severe".to_string(),
        urgency: "Immediate".to_string(),
        certainty: "Observed".to_string(),
        event: "雷电黄色预警".to_string(),
        headline: "北京市气象台发布雷电黄色预警".to_string(),
        description: "预计未来6小时本市将有雷阵雨并伴有短时大风。".to_string(),
        instruction: Some("减少户外停留并注意防雷避雨。".to_string()),
        area_desc: "北京市".to_string(),
        effective_at: Some("2026-06-15T09:30:00+08:00".to_string()),
        onset_at: Some("2026-06-15T10:00:00+08:00".to_string()),
        expires_at: Some("2026-06-15T18:00:00+08:00".to_string()),
        ends_at: Some("2026-06-15T18:00:00+08:00".to_string()),
        source_url: None,
        status: "active".to_string(),
        notified_at: None,
        fetched_at: "2026-06-15T02:00:00Z".to_string(),
    };

    let risky_event = CalendarEventItem {
        id: 77,
        source_id: 1,
        source_name: "本地天气日程".to_string(),
        provider: "local".to_string(),
        external_uid: "evt-outdoor-77".to_string(),
        title: "奥森公园户外拍摄".to_string(),
        description: Some("傍晚外景采风".to_string()),
        location: Some("奥林匹克森林公园".to_string()),
        start_at: "2026-06-15T14:00:00+08:00".to_string(),
        end_at: "2026-06-15T16:00:00+08:00".to_string(),
        timezone: "Asia/Shanghai".to_string(),
        all_day: false,
        city_id: Some(db_city.id),
        weather_link: Some(CalendarWeatherLink {
            event_id: 77,
            city_id: Some(db_city.id),
            risk_level: "high".to_string(),
            summary: "14:00 附近中雨概率达 82%，户外拍摄建议备雨具或改期。".to_string(),
            temp_expected: Some(25.5),
            precip_probability: Some(82.0),
            wind_speed: Some(22.0),
            weather_code: Some(63),
            data_source: "open_meteo_forecast".to_string(),
            evaluated_at: "2026-06-15T02:00:00Z".to_string(),
        }),
        data_source: "calendar_service".to_string(),
    };

    let insights = generate_proactive_insights(
        &db_city,
        Some(&bundle),
        std::slice::from_ref(&active_alert),
        std::slice::from_ref(&risky_event),
        &recs,
    );

    assert!(
        insights.len() >= 4,
        "expected alert, rain, temp swing/AQI/UV, and calendar insights"
    );
    assert!(
        insights
            .iter()
            .any(|i| i.severity == "warning" && i.title.contains("雷电黄色预警")),
        "active alert must produce warning insight"
    );
    assert!(
        insights
            .iter()
            .any(|i| i.intent == "rain_risk" && i.body.contains("82%")),
        "high rain probability must produce grounded rain insight"
    );
    assert!(
        insights
            .iter()
            .any(|i| i.severity == "warning" && i.title.contains("奥森公园户外拍摄")),
        "high-risk calendar event must produce warning insight"
    );

    // Verify severity ordering: warnings precede advisories, which precede info
    let rank = |s: &str| match s {
        "warning" => 0,
        "advisory" => 1,
        _ => 2,
    };
    for pair in insights.windows(2) {
        assert!(
            rank(&pair[0].severity) <= rank(&pair[1].severity),
            "insights must be ordered warning -> advisory -> info"
        );
    }

    let briefing = build_copilot_briefing(
        &db_city,
        Some(&bundle),
        &[active_alert],
        &[risky_event],
        &recs,
        Vec::new(),
    );
    assert_eq!(briefing.city_id, db_city.id);
    assert!(briefing.headline.contains("预警"));
    assert_eq!(briefing.proactive_insights.len(), insights.len());

    // Without weather bundle: must never fabricate numbers, safely emits missing-weather info card
    let no_weather_insights = generate_proactive_insights(&db_city, None, &[], &[], &[]);
    assert_eq!(no_weather_insights.len(), 1);
    assert_eq!(no_weather_insights[0].severity, "info");
    assert!(no_weather_insights[0].title.contains("尚未加载"));
}

// ============================================================================
// 5. Time Machine Strict 3-Source Separation & Annual Wrapped Calculations
// ============================================================================

#[test]
fn test_time_machine_three_sources_and_annual_wrapped() {
    let dir = tempdir().expect("create tempdir");
    let db = Database::open_at(dir.path().join("timemachine.sqlite"), true).expect("open DB");
    let city = db.list_cities().expect("default city").remove(0);

    // 1. Verify strict separation of historical_reanalysis, historical_forecast, and local_record
    let historical_days = vec![
        HistoricalWeatherDay {
            date: "2025-07-02".to_string(),
            temp_max: Some(35.2),
            temp_min: Some(24.0),
            temp_mean: Some(29.6),
            precipitation_sum: Some(0.0),
            rain_sum: Some(0.0),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(15.4),
            weather_code: Some(0),
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
        HistoricalWeatherDay {
            date: "2025-07-01".to_string(),
            temp_max: Some(31.0),
            temp_min: Some(21.5),
            temp_mean: Some(26.2),
            precipitation_sum: Some(18.6),
            rain_sum: Some(18.6),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(26.0),
            weather_code: Some(63),
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
    ];

    let forecast_runs = vec![TimelineSnapshot {
        id: 10,
        city_id: city.id,
        snapshot_date: "2025-07-01".to_string(),
        source_kind: "dirty_kind_must_be_normalized".to_string(),
        source_label: "old".to_string(),
        temp_max: Some(30.4),
        temp_min: Some(21.0),
        temp_mean: Some(25.7),
        precipitation_sum: Some(14.0),
        wind_speed_max: Some(22.0),
        weather_code: Some(61),
        data_source: "open_meteo_forecast".to_string(),
        recorded_at: "2025-06-30T06:00:00Z".to_string(),
    }];

    // Multiple local runtime records on 2025-07-01 -> must aggregate into 1 daily local_record snapshot
    let local_records = vec![
        LocalWeatherRecord {
            id: 1,
            city_id: city.id,
            recorded_at: "2025-07-01T08:00:00Z".to_string(),
            temperature: 22.0,
            apparent_temperature: Some(22.4),
            humidity: Some(72.0),
            precipitation: Some(2.5),
            wind_speed: Some(12.0),
            pressure: Some(1008.0),
            weather_code: Some(61),
            data_source: "local_runtime_cache".to_string(),
        },
        LocalWeatherRecord {
            id: 2,
            city_id: city.id,
            recorded_at: "2025-07-01T14:00:00Z".to_string(),
            temperature: 30.0,
            apparent_temperature: Some(31.2),
            humidity: Some(65.0),
            precipitation: Some(4.5),
            wind_speed: Some(19.5),
            pressure: Some(1006.0),
            weather_code: Some(61),
            data_source: "local_runtime_cache".to_string(),
        },
    ];

    let timeline = build_timeline_response(
        city.id,
        "2025-07-01",
        "2025-07-02",
        &historical_days,
        forecast_runs,
        &local_records,
    );

    assert_eq!(timeline.reanalysis_snapshots.len(), 2);
    assert_eq!(timeline.forecast_archive_snapshots.len(), 1);
    assert_eq!(timeline.local_record_snapshots.len(), 1);

    assert!(timeline
        .reanalysis_snapshots
        .iter()
        .all(|s| s.source_kind == SOURCE_KIND_REANALYSIS));
    assert_eq!(
        timeline.reanalysis_snapshots[0].snapshot_date, "2025-07-01",
        "reanalysis snapshots must be sorted ascending"
    );

    assert_eq!(
        timeline.forecast_archive_snapshots[0].source_kind,
        SOURCE_KIND_FORECAST_ARCHIVE
    );

    let local_day = &timeline.local_record_snapshots[0];
    assert_eq!(local_day.source_kind, SOURCE_KIND_LOCAL_RECORD);
    assert_eq!(local_day.temp_min, Some(22.0));
    assert_eq!(local_day.temp_max, Some(30.0));
    assert_eq!(local_day.temp_mean, Some(26.0));
    assert_eq!(local_day.precipitation_sum, Some(7.0));
    assert_eq!(local_day.wind_speed_max, Some(19.5));
    assert!(timeline.provenance_notice.contains("历史再分析"));
    assert!(timeline.provenance_notice.contains("历史预报归档"));
    assert!(timeline.provenance_notice.contains("本机实况记录"));

    // 2. Verify Annual Report & Wrapped Poster calculations + SQLite persistence
    let year_days = vec![
        HistoricalWeatherDay {
            date: "2025-01-15".to_string(),
            temp_max: Some(-2.0),
            temp_min: Some(-11.5),
            temp_mean: Some(-6.5),
            precipitation_sum: Some(3.0),
            rain_sum: Some(0.0),
            snowfall_sum: Some(3.0),
            wind_speed_max: Some(38.4),
            weather_code: Some(73), // snowy
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
        HistoricalWeatherDay {
            date: "2025-04-10".to_string(),
            temp_max: Some(22.0),
            temp_min: Some(10.0),
            temp_mean: Some(16.0),
            precipitation_sum: Some(0.0),
            rain_sum: Some(0.0),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(14.0),
            weather_code: Some(0), // sunny
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
        HistoricalWeatherDay {
            date: "2025-04-11".to_string(),
            temp_max: Some(24.0),
            temp_min: Some(12.0),
            temp_mean: Some(18.0),
            precipitation_sum: Some(0.0),
            rain_sum: Some(0.0),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(12.0),
            weather_code: Some(1), // sunny
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
        HistoricalWeatherDay {
            date: "2025-07-22".to_string(),
            temp_max: Some(39.4),
            temp_min: Some(26.5),
            temp_mean: Some(33.0),
            precipitation_sum: Some(64.2),
            rain_sum: Some(64.2),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(29.0),
            weather_code: Some(65), // rainy
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
        HistoricalWeatherDay {
            date: "2025-10-05".to_string(),
            temp_max: Some(19.5),
            temp_min: Some(9.5),
            temp_mean: Some(14.5),
            precipitation_sum: Some(0.0),
            rain_sum: Some(0.0),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(16.0),
            weather_code: Some(3), // cloudy
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
    ];

    let report = compute_annual_report(&city, 2025, &year_days).expect("compute annual report");
    assert_eq!(report.year, 2025);
    assert_eq!(report.days_analyzed, 5);
    assert_eq!(report.hottest_day.as_deref(), Some("2025-07-22"));
    assert_eq!(report.hottest_temp, Some(39.4));
    assert_eq!(report.coldest_day.as_deref(), Some("2025-01-15"));
    assert_eq!(report.coldest_temp, Some(-11.5));
    assert_eq!(report.wettest_day.as_deref(), Some("2025-07-22"));
    assert_eq!(report.wettest_precip_mm, Some(64.2));
    assert_eq!(report.windiest_day.as_deref(), Some("2025-01-15"));
    assert_eq!(report.windiest_speed_kmh, Some(38.4));
    assert_eq!(report.total_precip_mm, 67.2);
    assert_eq!(report.sunny_days, 2);
    assert_eq!(report.cloudy_days, 1);
    assert_eq!(report.rainy_days, 1);
    assert_eq!(report.snowy_days, 1);
    assert_eq!(report.monthly_stats.len(), 4);
    assert_eq!(report.data_source, HISTORICAL_DATA_SOURCE);
    assert!(!report.disclaimer.is_empty());

    // Wrapped poster checks
    assert_eq!(report.wrapped_poster.year, 2025);
    assert!(!report.wrapped_poster.persona_title.is_empty());
    assert!(!report.wrapped_poster.persona_subtitle.is_empty());
    assert_eq!(report.wrapped_poster.highlights.len(), 4);
    assert!(report.wrapped_poster.accent_gradient.contains("linear-gradient"));
    assert!(!report.wrapped_poster.data_source_badge.is_empty());

    // Persist and read back annual report
    db.upsert_annual_weather_report(&report)
        .expect("persist annual report");
    let loaded = db
        .get_annual_weather_report(city.id, 2025)
        .expect("query annual report")
        .expect("annual report must exist in SQLite");
    assert_eq!(loaded.hottest_day, report.hottest_day);
    assert_eq!(loaded.wrapped_poster.persona_title, report.wrapped_poster.persona_title);

    // Date bounds validation rejects pre-1940 and far-future years
    assert!(matches!(
        resolve_annual_date_bounds(1939),
        Err(AppError::Validation(_))
    ));
    assert!(matches!(
        resolve_annual_date_bounds(2099),
        Err(AppError::Validation(_))
    ));
}

// ============================================================================
// 6. Calendar RFC 5545 ICS TZID/DST, Malformed ICS & Revoked Source Rejection
// ============================================================================

#[tokio::test]
async fn test_calendar_ics_tzid_dst_malformed_and_revoked_source() {
    // 1. Multi-timezone + Summer/Winter DST + Folded Line + All-Day + Skipped Malformed VEVENT
    let ics_payload = concat!(
        "BEGIN:VCALENDAR\r\n",
        "VERSION:2.0\r\n",
        "PRODID:-//Weather Test//EN\r\n",
        "BEGIN:VEVENT\r\n",
        "UID:ny-summer-dst\r\n",
        "SUMMARY:New York Summer Outdoor\r\n",
        "  Kickoff\r\n",
        "LOCATION:Central Park\\, NYC\r\n",
        "DTSTART;TZID=America/New_York:20260715T090000\r\n",
        "DTEND;TZID=America/New_York:20260715T110000\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\n",
        "UID:ny-winter-std\r\n",
        "SUMMARY:New York Winter Meeting\r\n",
        "DTSTART;TZID=America/New_York:20260115T090000\r\n",
        "DTEND;TZID=America/New_York:20260115T103000\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\n",
        "UID:shanghai-event\r\n",
        "SUMMARY:上海浦东外拍\r\n",
        "DTSTART;TZID=Asia/Shanghai:20260715T140000\r\n",
        "DURATION:PT2H\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\n",
        "UID:ny-dst-spring-gap\r\n",
        "SUMMARY:DST Spring Forward Gap Event\r\n",
        "DTSTART;TZID=America/New_York:20260308T023000\r\n",
        "DTEND;TZID=America/New_York:20260308T033000\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\n",
        "UID:broken-missing-dtstart\r\n",
        "SUMMARY:Broken Event Without Start\r\n",
        "END:VEVENT\r\n",
        "END:VCALENDAR\r\n"
    );

    let (events, warnings) = parse_ics(ics_payload).expect("valid VCALENDAR with TZIDs must parse");
    assert_eq!(events.len(), 4, "4 valid events parsed, 1 malformed skipped");
    assert!(
        warnings.len() >= 2,
        "must warn on both DST spring-forward gap and missing DTSTART"
    );

    // America/New_York Summer -> EDT (-04:00)
    let ny_summer = events
        .iter()
        .find(|e| e.external_uid == "ny-summer-dst")
        .expect("ny summer event");
    assert_eq!(ny_summer.title, "New York Summer Outdoor Kickoff");
    assert_eq!(ny_summer.location.as_deref(), Some("Central Park, NYC"));
    assert_eq!(ny_summer.timezone, "America/New_York");
    assert_eq!(ny_summer.start_at, "2026-07-15T09:00:00-04:00");
    assert_eq!(ny_summer.end_at, "2026-07-15T11:00:00-04:00");

    // America/New_York Winter -> EST (-05:00)
    let ny_winter = events
        .iter()
        .find(|e| e.external_uid == "ny-winter-std")
        .expect("ny winter event");
    assert_eq!(ny_winter.timezone, "America/New_York");
    assert_eq!(ny_winter.start_at, "2026-01-15T09:00:00-05:00");
    assert_eq!(ny_winter.end_at, "2026-01-15T10:30:00-05:00");

    // Asia/Shanghai (+08:00) + DURATION:PT2H
    let shanghai = events
        .iter()
        .find(|e| e.external_uid == "shanghai-event")
        .expect("shanghai event");
    assert_eq!(shanghai.timezone, "Asia/Shanghai");
    assert_eq!(shanghai.start_at, "2026-07-15T14:00:00+08:00");
    assert_eq!(shanghai.end_at, "2026-07-15T16:00:00+08:00");

    // 2. Malformed ICS files strictly rejected
    let empty_err = parse_ics("   ").expect_err("empty ICS must fail");
    assert!(empty_err.to_string().contains(INVALID_ICS_ERROR));

    let garbage_err =
        parse_ics("<html><body>Not an iCalendar feed</body></html>").expect_err("HTML must fail");
    assert!(garbage_err.to_string().contains(INVALID_ICS_ERROR));

    // 3. Revoked calendar source & non-read_only scope strictly rejected (before any network call)
    let now = Utc::now().to_rfc3339();
    let revoked_source = CalendarSource {
        id: 2,
        name: "Revoked Outlook Feed".to_string(),
        provider: "outlook".to_string(),
        source_url: Some("https://outlook.live.com/owa/calendar/demo/calendar.ics".to_string()),
        access_scope: "read_only".to_string(),
        auth_status: "revoked".to_string(),
        enabled: false,
        last_synced_at: None,
        last_error: None,
        data_source: "calendar_service".to_string(),
        created_at: now.clone(),
        updated_at: now.clone(),
    };

    let sync_err = validate_source_for_sync(&revoked_source)
        .expect_err("revoked calendar source must be rejected");
    assert!(sync_err.to_string().contains(REVOKED_SOURCE_ERROR));

    let remote_err = CalendarService::new()
        .fetch_remote_ics(&revoked_source)
        .await
        .expect_err("fetch_remote_ics must reject revoked source before network I/O");
    assert!(remote_err.to_string().contains(REVOKED_SOURCE_ERROR));

    let write_scope_source = CalendarSource {
        access_scope: "read_write".to_string(),
        auth_status: "connected".to_string(),
        ..revoked_source
    };
    let scope_err = validate_source_for_sync(&write_scope_source)
        .expect_err("non-read_only calendar access scope must be rejected");
    assert!(scope_err.to_string().contains("read_only"));
}

// ============================================================================
// 7. LIVE Confidence Engine: Multi-Model + Ensemble + Verification MAE Math
// ============================================================================

#[tokio::test]
async fn test_live_confidence_multi_model_ensemble_and_verification() {
    let engine = ConfidenceEngine::new();

    // LIVE Open-Meteo Multi-Model Comparison (Beijing: 39.9042, 116.4074)
    let (multi_points, multi_latency) = engine
        .fetch_multi_model_comparison(39.9042, 116.4074)
        .await
        .expect("LIVE Open-Meteo multi-model API must succeed");

    assert!(
        !multi_points.is_empty(),
        "live multi-model comparison must return hourly points"
    );
    assert!(multi_latency >= 0);
    assert!(
        multi_points
            .iter()
            .any(|p| p.ecmwf_temp.is_some() && p.gfs_temp.is_some() && p.icon_temp.is_some()),
        "live multi-model comparison must populate ECMWF, GFS, and ICON temperatures"
    );
    assert!(
        multi_points
            .iter()
            .all(|p| p.spread_temp.is_finite() && p.spread_temp >= 0.0),
        "all inter-model temperature spreads must be finite and non-negative"
    );

    // LIVE Open-Meteo Ensemble Forecast Spread (Beijing: 39.9042, 116.4074)
    let (ensemble_points, member_count, ens_latency) = engine
        .fetch_ensemble_spread(39.9042, 116.4074)
        .await
        .expect("LIVE Open-Meteo ensemble API must succeed");

    assert!(
        !ensemble_points.is_empty(),
        "live ensemble forecast must return hourly spread points"
    );
    assert!(
        member_count >= 10,
        "ICON seamless ensemble should provide >= 10 members, got {member_count}"
    );
    assert!(ens_latency >= 0);
    for pt in &ensemble_points {
        assert!(
            pt.p10_temp <= pt.median_temp && pt.median_temp <= pt.p90_temp,
            "percentile monotonicity violated at {}: p10={} p50={} p90={}",
            pt.time,
            pt.p10_temp,
            pt.median_temp,
            pt.p90_temp
        );
        assert!(pt.std_dev_temp >= 0.0 && pt.std_dev_temp.is_finite());
        assert!(pt.member_count >= 10);
    }

    // Forecast Verification MAE Math & Scientific Integrity Disclaimer
    let city = sample_city(1, "Beijing", "北京", 39.9042, 116.4074, "Asia/Shanghai");
    let unverified_runs = vec![
        (
            "open_meteo_forecast".to_string(),
            "2026-06-10T06:00:00Z".to_string(),
            "2026-06-11".to_string(),
            Some(29.0),
            Some(18.5),
            Some(4.0),
        ),
        (
            "open_meteo_forecast".to_string(),
            "2026-06-10T06:00:00Z".to_string(),
            "2026-06-12".to_string(),
            Some(32.0),
            Some(19.5),
            Some(1.0),
        ),
    ];
    let observed_days = vec![
        HistoricalWeatherDay {
            date: "2026-06-11".to_string(),
            temp_max: Some(28.0), // |29.0 - 28.0| = 1.0
            temp_min: Some(18.0), // |18.5 - 18.0| = 0.5
            temp_mean: Some(23.0),
            precipitation_sum: Some(6.0), // |4.0 - 6.0| = 2.0
            rain_sum: Some(6.0),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(18.0),
            weather_code: Some(61),
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
        HistoricalWeatherDay {
            date: "2026-06-12".to_string(),
            temp_max: Some(29.0), // |32.0 - 29.0| = 3.0 -> MAE Max = (1.0 + 3.0)/2 = 2.0
            temp_min: Some(18.0), // |19.5 - 18.0| = 1.5 -> MAE Min = (0.5 + 1.5)/2 = 1.0
            temp_mean: Some(23.5),
            precipitation_sum: Some(0.0), // |1.0 - 0.0| = 1.0
            rain_sum: Some(0.0),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(14.0),
            weather_code: Some(1),
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        },
    ];

    let verifications =
        verify_forecasts_against_observations(city.id, &unverified_runs, &observed_days);
    assert_eq!(verifications.len(), 2);
    assert_eq!(verifications[0].lead_days, 1);
    assert_eq!(verifications[0].temp_max_abs_error, Some(1.0));
    assert_eq!(verifications[0].temp_min_abs_error, Some(0.5));
    assert_eq!(verifications[0].precip_abs_error, Some(2.0));
    assert_eq!(verifications[1].lead_days, 2);
    assert_eq!(verifications[1].temp_max_abs_error, Some(3.0));
    assert_eq!(verifications[1].temp_min_abs_error, Some(1.5));

    let sources = vec![DataSourceStatusRecord {
        source_id: "open_meteo_multi_model".to_string(),
        display_name: "Open-Meteo Multi-Model".to_string(),
        model_version: "ecmwf_ifs025 / gfs_seamless / icon_seamless".to_string(),
        status: "healthy".to_string(),
        last_success_at: Some(Utc::now().to_rfc3339()),
        last_attempt_at: Some(Utc::now().to_rfc3339()),
        latency_ms: Some(multi_latency),
        data_delay_seconds: Some(0),
        last_error: None,
        updated_at: Utc::now().to_rfc3339(),
    }];

    let report = assemble_confidence_report(
        &city,
        sources,
        multi_points,
        ensemble_points,
        member_count,
        verifications,
    );

    assert_eq!(report.verification_sample_count, 2);
    assert_eq!(report.verification_mae_max_c, Some(2.0));
    assert_eq!(report.verification_mae_min_c, Some(1.0));
    assert!(report.avg_inter_model_spread_c.is_some());
    assert_eq!(report.scientific_disclaimer, SCIENTIFIC_DISCLAIMER);
    assert!(
        report.scientific_disclaimer.contains("不等同于预报准确率"),
        "scientific disclaimer must explicitly clarify that model agreement != forecast accuracy"
    );
    assert!(
        report.scientific_disclaimer.contains("绝不伪造"),
        "scientific disclaimer must state no fabricated confidence scores"
    );
}

// ============================================================================
// 8. Automation Security Allowlist, Cooldown Deduplication & Transient Retry
// ============================================================================

struct FlakyActionExecutor {
    fail_before_success: usize,
    call_count: AtomicUsize,
}

impl FlakyActionExecutor {
    fn new(fail_before_success: usize) -> Self {
        Self {
            fail_before_success,
            call_count: AtomicUsize::new(0),
        }
    }

    fn calls(&self) -> usize {
        self.call_count.load(Ordering::SeqCst)
    }
}

impl AutomationActionExecutor for FlakyActionExecutor {
    fn execute_action(
        &self,
        action: &AutomationAction,
        _rule: &AutomationRule,
        _ctx: &AutomationEvalContext<'_>,
    ) -> AppResult<String> {
        let attempt = self.call_count.fetch_add(1, Ordering::SeqCst) + 1;
        if attempt <= self.fail_before_success {
            return Err(AppError::ExternalService(format!(
                "transient failure on attempt {attempt}"
            )));
        }
        Ok(format!("dispatched {}", action.kind))
    }
}

#[test]
fn test_automation_security_allowlist_dedup_and_retry() {
    let dir = tempdir().expect("create tempdir");
    let db = Database::open_at(dir.path().join("automation.sqlite"), true).expect("open DB");
    let city = db.list_cities().expect("default city").remove(0);
    let bundle = sample_rich_weather_bundle(city.clone());

    // 1. Security allowlist: PowerShell / CMD / Shell / Exec actions MUST be strictly rejected
    for forbidden_action in ["powershell", "cmd", "shell", "bash", "exec", "run_script"] {
        let malicious_input = AutomationRuleInput {
            id: None,
            name: format!("Malicious {forbidden_action} Rule"),
            description: "Should be blocked".to_string(),
            enabled: true,
            trigger: AutomationTrigger {
                kind: "precipitation_probability".to_string(),
                operator: "gte".to_string(),
                threshold: Some(50.0),
                value_text: None,
            },
            conditions: Vec::new(),
            actions: vec![AutomationAction {
                kind: forbidden_action.to_string(),
                title: None,
                message: Some("calc.exe".to_string()),
                theme_slug: None,
                sound_kind: None,
            }],
            cooldown_minutes: 30,
            max_retries: 1,
        };

        let val_err = validate_rule_input(&malicious_input)
            .expect_err("forbidden shell action must fail validation");
        assert!(
            val_err.to_string().contains(SECURITY_REJECT_ACTION_MSG),
            "expected security reject message for {forbidden_action}, got: {val_err}"
        );

        let db_err = db
            .save_automation_rule(&malicious_input)
            .expect_err("DB layer must also reject forbidden shell actions");
        assert!(
            matches!(db_err, AppError::Validation(_)),
            "DB layer must reject forbidden shell action with Validation error, got: {db_err}"
        );
    }

    // Defense-in-depth at execution time even if a crafted rule bypasses validation
    let now = Utc::now();
    let crafted_shell_rule = AutomationRule {
        id: 999,
        name: "Bypass Attempt".to_string(),
        description: String::new(),
        schema_version: "2.0".to_string(),
        rule_version: 1,
        enabled: true,
        trigger: AutomationTrigger {
            kind: "precipitation_probability".to_string(),
            operator: "gte".to_string(),
            threshold: Some(50.0),
            value_text: None,
        },
        conditions: Vec::new(),
        actions: vec![AutomationAction {
            kind: "powershell".to_string(),
            title: None,
            message: Some("whoami".to_string()),
            theme_slug: None,
            sound_kind: None,
        }],
        cooldown_minutes: 60,
        max_retries: 2,
        last_triggered_at: None,
        created_at: now.to_rfc3339(),
        updated_at: now.to_rfc3339(),
    };

    let ctx = AutomationEvalContext {
        city: &city,
        bundle: &bundle,
        active_alerts: &[],
        solar_phase: "day",
        local_hour: 10,
        event_id: Some("evt-auto-1"),
    };

    let guard_executor = FlakyActionExecutor::new(0);
    let blocked_exec = execute_rule_with_retry(&crafted_shell_rule, &ctx, false, false, &guard_executor);
    assert_eq!(blocked_exec.status, "failed");
    assert_eq!(guard_executor.calls(), 0, "forbidden action must never execute");
    assert!(blocked_exec
        .error_message
        .as_deref()
        .unwrap_or("")
        .contains(SECURITY_REJECT_ACTION_MSG));

    // 2. Save a valid allowlisted rule & test cooldown deduplication (`skipped_cooldown`)
    let valid_input = AutomationRuleInput {
        id: None,
        name: "降雨提醒安全规则".to_string(),
        description: "降雨概率 >= 60% 发送系统通知".to_string(),
        enabled: true,
        trigger: AutomationTrigger {
            kind: "precipitation_probability".to_string(),
            operator: "gte".to_string(),
            threshold: Some(60.0),
            value_text: None,
        },
        conditions: vec![AutomationCondition {
            kind: "time_window".to_string(),
            logic: "and".to_string(),
            city_id: None,
            start_hour: Some(7),
            end_hour: Some(22),
            min_value: None,
            max_value: None,
            weather_scene: None,
        }],
        actions: vec![AutomationAction {
            kind: "windows_notification".to_string(),
            title: Some("降雨预警".to_string()),
            message: Some("请携带雨具".to_string()),
            theme_slug: None,
            sound_kind: None,
        }],
        cooldown_minutes: 60,
        max_retries: 2,
    };

    validate_rule_input(&valid_input).expect("valid allowlisted rule passes validation");
    let mut saved_rule = db
        .save_automation_rule(&valid_input)
        .expect("save valid automation rule");

    let (matched, summary) = evaluate_rule(&saved_rule, &ctx);
    assert!(matched, "82% rain prob at hour 10 must match rule");
    assert!(summary.contains("82%"));

    // Simulate rule triggered 15 minutes ago -> inside 60-min cooldown window
    saved_rule.last_triggered_at = Some((now - ChronoDuration::minutes(15)).to_rfc3339());
    assert!(is_rule_in_cooldown(&saved_rule, now));
    assert!(!is_rule_in_cooldown(
        &saved_rule,
        now + ChronoDuration::minutes(50)
    ));

    let dedup_executor = FlakyActionExecutor::new(0);
    let skipped = execute_rule_with_retry(&saved_rule, &ctx, false, true, &dedup_executor);
    assert_eq!(skipped.status, "skipped_cooldown");
    assert_eq!(skipped.attempt, 0);
    assert!(skipped.actions_executed.is_empty());
    assert_eq!(skipped.dedup_key, compute_dedup_key(&saved_rule, city.id));
    assert_eq!(
        dedup_executor.calls(),
        0,
        "cooldown-suppressed rule must not execute any action"
    );

    // 3. Transient failure retries cleanly and succeeds on attempt 2 (`retried_success`)
    let flaky_executor = FlakyActionExecutor::new(1);
    let retried = execute_rule_with_retry(&saved_rule, &ctx, false, false, &flaky_executor);
    assert_eq!(retried.status, "retried_success");
    assert_eq!(retried.attempt, 2);
    assert!(retried.error_message.is_none());
    assert_eq!(retried.actions_executed.len(), 1);
    assert_eq!(flaky_executor.calls(), 2);

    // Persist audit executions to SQLite & confirm retrieval
    db.insert_automation_execution(&skipped)
        .expect("log skipped execution");
    db.insert_automation_execution(&retried)
        .expect("log retried execution");
    let logs = db
        .list_automation_executions(10)
        .expect("list automation executions");
    assert_eq!(logs.len(), 2);
}

// ============================================================================
// 9. Dynamic Wallpaper Manager with Mock Adapter + Guaranteed Exit Restoration
// ============================================================================

struct TestWallpaperAdapter {
    current: Mutex<Option<String>>,
    set_history: Mutex<Vec<PathBuf>>,
    get_count: AtomicUsize,
}

impl TestWallpaperAdapter {
    fn new(initial: Option<&str>) -> Self {
        Self {
            current: Mutex::new(initial.map(ToString::to_string)),
            set_history: Mutex::new(Vec::new()),
            get_count: AtomicUsize::new(0),
        }
    }

    fn current_path(&self) -> Option<String> {
        self.current.lock().unwrap().clone()
    }

    fn set_history(&self) -> Vec<PathBuf> {
        self.set_history.lock().unwrap().clone()
    }

    fn get_count(&self) -> usize {
        self.get_count.load(Ordering::SeqCst)
    }
}

impl WallpaperSystemAdapter for TestWallpaperAdapter {
    fn get_current_wallpaper(&self) -> AppResult<Option<String>> {
        self.get_count.fetch_add(1, Ordering::SeqCst);
        Ok(self.current.lock().unwrap().clone())
    }

    fn set_wallpaper(&self, path: &Path) -> AppResult<()> {
        let p = path.to_path_buf();
        self.set_history.lock().unwrap().push(p.clone());
        let text = p.to_string_lossy().to_string();
        *self.current.lock().unwrap() = if text.is_empty() { None } else { Some(text) };
        Ok(())
    }
}

#[test]
fn test_dynamic_wallpaper_mock_adapter_exit_restoration() {
    let dir = tempdir().expect("create tempdir");
    let out_dir = dir.path().join("rendered_wallpapers");
    let original_path = r"C:\Users\TestUser\Pictures\original_user_wallpaper.jpg";

    // Create a real custom wallpaper file with sentinel bytes to prove zero overwrite
    let custom_file = dir.path().join("my_custom_rain.png");
    let sentinel_bytes = b"CUSTOM_USER_WALLPAPER_SENTINEL_DO_NOT_MODIFY_987654321";
    fs::write(&custom_file, sentinel_bytes).expect("write custom wallpaper file");

    let now = Utc::now().to_rfc3339();
    let profiles = vec![
        WallpaperProfile {
            id: 1,
            name: "晴空动态壁纸".to_string(),
            mode: "procedural_weather".to_string(),
            weather_scene: "clear".to_string(),
            image_path: None,
            fit_mode: "fill".to_string(),
            enabled: true,
            is_builtin: true,
            data_source: "wallpaper_manager".to_string(),
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        WallpaperProfile {
            id: 2,
            name: "我的雨夜自定义图".to_string(),
            mode: "custom_image".to_string(),
            weather_scene: "rain".to_string(),
            image_path: Some(custom_file.to_string_lossy().to_string()),
            fit_mode: "fill".to_string(),
            enabled: true,
            is_builtin: false,
            data_source: "wallpaper_manager".to_string(),
            created_at: now.clone(),
            updated_at: now,
        },
    ];

    let adapter = Arc::new(TestWallpaperAdapter::new(Some(original_path)));
    let manager = WallpaperManager::with_adapter(out_dir.clone(), adapter.clone());

    // Use low-power 720p mode for snappy test PNG rendering
    manager.update_config(
        &WallpaperConfigPatch {
            auto_switch: Some(true),
            low_power: Some(true),
            restore_on_exit: Some(true),
        },
        profiles.clone(),
        2,
    );

    // 1. First apply captures original wallpaper exactly once & writes procedural PNG
    let s1 = manager
        .apply_for_scene("clear", "day", &profiles, None, 2)
        .expect("apply clear day procedural wallpaper");
    assert!(s1.active);
    assert!(!s1.paused);
    assert_eq!(s1.original_wallpaper_path.as_deref(), Some(original_path));
    assert_eq!(s1.last_scene_key.as_deref(), Some("clear_day"));
    assert_eq!(adapter.get_count(), 1);

    let applied_png = PathBuf::from(s1.current_applied_path.as_deref().unwrap());
    assert!(applied_png.exists(), "rendered PNG must exist on disk");
    let png_header = fs::read(&applied_png).expect("read rendered PNG");
    assert!(
        png_header.starts_with(&[0x89, b'P', b'N', b'G']),
        "rendered file must be a valid PNG"
    );

    // 2. Apply custom image profile -> original_wallpaper_path unchanged & custom file untouched
    let s2 = manager
        .apply_for_scene("rain", "night", &profiles, Some(2), 2)
        .expect("apply custom rain wallpaper");
    assert_eq!(s2.original_wallpaper_path.as_deref(), Some(original_path));
    assert_eq!(adapter.get_count(), 1, "original must only be captured once");
    assert_eq!(
        adapter.current_path().as_deref(),
        Some(custom_file.to_string_lossy().as_ref())
    );
    assert_eq!(
        fs::read(&custom_file).expect("read custom file after apply"),
        sentinel_bytes,
        "user's custom wallpaper file must NEVER be overwritten or modified"
    );

    // 3. Pause defers automatic weather switches; Resume applies the queued scene
    let paused_status = manager
        .set_paused(true, profiles.clone(), 2)
        .expect("pause wallpaper manager");
    assert!(paused_status.paused);
    let set_count_while_paused = adapter.set_history().len();

    let deferred = manager
        .sync_for_weather_if_auto("snow", "day", &profiles, 2)
        .expect("auto sync while paused")
        .expect("status returned while active");
    assert!(deferred.paused);
    assert_eq!(
        adapter.set_history().len(),
        set_count_while_paused,
        "paused manager must not call OS set_wallpaper"
    );

    let resumed = manager
        .set_paused(false, profiles.clone(), 2)
        .expect("resume wallpaper manager");
    assert!(!resumed.paused);
    assert_eq!(resumed.last_scene_key.as_deref(), Some("snow_day"));
    assert_eq!(adapter.set_history().len(), set_count_while_paused + 1);

    // 4. Guaranteed exit restoration restores original wallpaper cleanly
    manager.restore_original_on_exit();
    assert_eq!(adapter.current_path().as_deref(), Some(original_path));
    let after_exit = manager.status(profiles.clone(), 2);
    assert!(!after_exit.active);
    assert!(after_exit.current_applied_path.is_none());

    // 5. Verify Drop also guarantees restoration if manager is dropped while active
    let adapter_drop = Arc::new(TestWallpaperAdapter::new(Some(original_path)));
    {
        let scoped = WallpaperManager::with_adapter(out_dir, adapter_drop.clone());
        scoped.update_config(
            &WallpaperConfigPatch {
                auto_switch: Some(true),
                low_power: Some(true),
                restore_on_exit: Some(true),
            },
            profiles.clone(),
            1,
        );
        scoped
            .apply_for_scene("clear", "sunset", &profiles, Some(1), 1)
            .expect("apply before drop");
        assert_ne!(adapter_drop.current_path().as_deref(), Some(original_path));
    }
    assert_eq!(
        adapter_drop.current_path().as_deref(),
        Some(original_path),
        "dropping an active WallpaperManager must automatically restore original wallpaper"
    );
}

// ============================================================================
// 10. Travel Planner: Near-Term (<16d) Forecast vs Far-Future (>16d) Climate Ref
// ============================================================================

async fn spawn_mock_open_meteo_server() -> (String, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock HTTP listener");
    let addr = listener.local_addr().expect("local addr");

    let handle = tokio::spawn(async move {
        // Serve up to 12 requests (forecast + 3 historical archive reference years)
        for _ in 0..12 {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let mut buf = [0u8; 4096];
            let Ok(n) = socket.read(&mut buf).await else {
                continue;
            };
            let req = String::from_utf8_lossy(&buf[..n]);
            let first_line = req.lines().next().unwrap_or("");
            let path = first_line.split_whitespace().nth(1).unwrap_or("");

            let body = if path.starts_with("/forecast") {
                // Near-term pleasant sunny Kyoto forecast (2026-05-03 .. 2026-05-06)
                json!({
                    "timezone": "Asia/Tokyo",
                    "utc_offset_seconds": 32400,
                    "current": {
                        "time": "2026-05-01T12:00",
                        "temperature_2m": 22.0,
                        "apparent_temperature": 21.5,
                        "relative_humidity_2m": 52.0,
                        "precipitation": 0.0,
                        "rain": 0.0,
                        "showers": 0.0,
                        "snowfall": 0.0,
                        "weather_code": 0,
                        "cloud_cover": 10.0,
                        "pressure_msl": 1016.0,
                        "wind_speed_10m": 10.0,
                        "wind_direction_10m": 180.0,
                        "wind_gusts_10m": 15.0,
                        "is_day": 1
                    },
                    "hourly": {
                        "time": ["2026-05-01T12:00"],
                        "temperature_2m": [22.0],
                        "weather_code": [0],
                        "is_day": [1]
                    },
                    "daily": {
                        "time": ["2026-05-03", "2026-05-04", "2026-05-05", "2026-05-06"],
                        "weather_code": [0, 1, 1, 0],
                        "temperature_2m_max": [24.0, 25.0, 23.5, 24.5],
                        "temperature_2m_min": [14.0, 15.0, 14.5, 15.0],
                        "precipitation_sum": [0.0, 0.0, 0.2, 0.0],
                        "precipitation_probability_max": [5.0, 10.0, 15.0, 5.0],
                        "wind_speed_10m_max": [12.0, 14.0, 13.0, 11.0],
                        "wind_direction_10m_dominant": [180.0, 180.0, 175.0, 190.0]
                    }
                })
                .to_string()
            } else {
                // Historical archive statistical reference for far-future rainy/chilly Sapporo window
                // Extract requested start_date year so dates align cleanly with requested window
                let year = path
                    .split("start_date=")
                    .nth(1)
                    .and_then(|s| s.get(..4))
                    .unwrap_or("2025");
                json!({
                    "daily": {
                        "time": [
                            format!("{year}-07-10"),
                            format!("{year}-07-11"),
                            format!("{year}-07-12"),
                            format!("{year}-07-13")
                        ],
                        "weather_code": [63, 61, 63, 3],
                        "temperature_2m_max": [19.0, 18.0, 17.5, 20.0],
                        "temperature_2m_min": [11.0, 10.5, 10.0, 11.5],
                        "temperature_2m_mean": [15.0, 14.2, 13.8, 15.7],
                        "precipitation_sum": [14.5, 8.2, 12.0, 0.4],
                        "rain_sum": [14.5, 8.2, 12.0, 0.4],
                        "snowfall_sum": [0.0, 0.0, 0.0, 0.0],
                        "wind_speed_10m_max": [34.0, 28.0, 36.0, 22.0]
                    }
                })
                .to_string()
            };

            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = socket.write_all(resp.as_bytes()).await;
        }
    });

    (format!("http://{addr}"), handle)
}

#[tokio::test]
async fn test_travel_planner_forecast_vs_historical_climate_reference() {
    let (base_url, server_handle) = spawn_mock_open_meteo_server().await;
    let provider = OpenMeteoProvider::with_base_urls(
        format!("{base_url}/forecast"),
        format!("{base_url}/search"),
        format!("{base_url}/air"),
        format!("{base_url}/archive"),
    );

    let today = NaiveDate::from_ymd_opt(2026, 5, 1).expect("valid date");

    // 1. Near-term destination (within 16-day forecast horizon: +2d to +5d)
    let near_dest = TravelDestination {
        id: 1,
        plan_id: 1,
        city_name: "京都".to_string(),
        country: "日本".to_string(),
        admin1: "Kyoto".to_string(),
        latitude: 35.0116,
        longitude: 135.7681,
        timezone: "Asia/Tokyo".to_string(),
        arrival_date: "2026-05-03".to_string(),
        departure_date: "2026-05-06".to_string(),
        sort_order: 0,
        notes: "清水寺与岚山".to_string(),
        weather: None,
    };

    let near_snap = evaluate_destination_weather_at(&provider, &near_dest, today)
        .await
        .expect("near-term destination evaluation must succeed");

    assert!(!near_snap.is_climate_estimate, "<16d trip must use live forecast");
    assert_eq!(near_snap.data_source, DATA_SOURCE_FORECAST_16D);
    assert!(near_snap.disclaimer.is_none());
    assert_eq!(near_snap.daily.len(), 4);
    assert!(near_snap.weather_score >= 85, "sunny mild Kyoto should score high");
    assert!(!near_snap.packing.is_empty());
    assert!(!near_snap.activities.is_empty());

    // 2. Far-future destination (>16 days ahead: +70d to +73d -> 3-year historical climate reference)
    let far_dest = TravelDestination {
        id: 2,
        plan_id: 1,
        city_name: "札幌".to_string(),
        country: "日本".to_string(),
        admin1: "Hokkaido".to_string(),
        latitude: 43.0618,
        longitude: 141.3545,
        timezone: "Asia/Tokyo".to_string(),
        arrival_date: "2026-07-10".to_string(),
        departure_date: "2026-07-13".to_string(),
        sort_order: 1,
        notes: "夏季避暑".to_string(),
        weather: None,
    };

    let far_snap = evaluate_destination_weather_at(&provider, &far_dest, today)
        .await
        .expect("far-future destination evaluation must use historical climate reference");

    assert!(
        far_snap.is_climate_estimate,
        ">16d trip MUST set is_climate_estimate = true"
    );
    assert_eq!(far_snap.data_source, DATA_SOURCE_HISTORICAL_CLIMATE);
    assert_eq!(
        far_snap.disclaimer.as_deref(),
        Some(CLIMATE_ESTIMATE_DISCLAIMER),
        "far-future snapshot must include explicit climate disclaimer"
    );
    assert_eq!(far_snap.daily.len(), 4);
    assert_eq!(far_snap.rainy_days, 3);
    assert!(
        near_snap.weather_score > far_snap.weather_score,
        "sunny near-term destination ({}) must outscore rainy windy stop ({})",
        near_snap.weather_score,
        far_snap.weather_score
    );
    assert!(
        far_snap
            .packing
            .iter()
            .any(|item| item.contains("雨伞") || item.contains("雨衣")),
        "rainy destination packing list must recommend rain gear"
    );
    assert!(
        far_snap.packing.iter().any(|item| item.contains("防风")),
        "windy destination packing list must recommend windproof layer"
    );

    // Verify direct scoring sanity for empty daily previews
    let empty_snap = score_and_advise_destination(
        &far_dest,
        &[],
        DATA_SOURCE_HISTORICAL_CLIMATE,
        true,
        Some(CLIMATE_ESTIMATE_DISCLAIMER.to_string()),
    );
    assert!(empty_snap.is_climate_estimate);
    assert_eq!(empty_snap.weather_score, 50);

    server_handle.abort();
}
