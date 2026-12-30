use chrono::{DateTime, Duration, Local, Utc};
use tempfile::tempdir;

use weather_lib::database::Database;
use weather_lib::error::AppError;
use weather_lib::models::{
    AirQualityData, City, CurrentWeather, DailyForecastPoint, HistoricalWeatherDay,
    HourlyForecastPoint, LocalWeatherRecord, NewCityInput, UserSettings, WeatherAlert,
    WeatherBundle,
};
use weather_lib::providers::ai::AiProvider;
use weather_lib::providers::alerts::{meets_min_severity, AlertProviderRegistry};
use weather_lib::providers::open_meteo::OpenMeteoProvider;
use weather_lib::providers::rainviewer::RainViewerProvider;
use weather_lib::services::rule_engine::{
    generate_local_advice, WeatherContextSnapshot, LOCAL_RULE_ENGINE_BADGE,
};
use weather_lib::services::secrets;

#[allow(clippy::too_many_arguments)]
fn sample_new_city(
    name: &str,
    local_name: Option<&str>,
    country: &str,
    country_code: &str,
    admin1: &str,
    latitude: f64,
    longitude: f64,
    timezone: &str,
    is_default: Option<bool>,
) -> NewCityInput {
    NewCityInput {
        name: name.to_string(),
        local_name: local_name.map(ToString::to_string),
        country: country.to_string(),
        country_code: country_code.to_string(),
        admin1: admin1.to_string(),
        latitude,
        longitude,
        timezone: timezone.to_string(),
        is_default,
        is_auto_located: Some(false),
    }
}

#[allow(clippy::too_many_arguments)]
fn sample_city_model(
    id: i64,
    name: &str,
    local_name: Option<&str>,
    country: &str,
    country_code: &str,
    admin1: &str,
    latitude: f64,
    longitude: f64,
    timezone: &str,
) -> City {
    let now = Utc::now().to_rfc3339();
    City {
        id,
        name: name.to_string(),
        local_name: local_name.map(ToString::to_string),
        country: country.to_string(),
        country_code: country_code.to_string(),
        admin1: admin1.to_string(),
        latitude,
        longitude,
        timezone: timezone.to_string(),
        is_default: id == 1,
        sort_order: id as i32,
        is_auto_located: false,
        created_at: now.clone(),
        updated_at: now,
    }
}

fn sample_current_weather(temp: f64, apparent: f64, humidity: f64, precip: f64) -> CurrentWeather {
    CurrentWeather {
        time: "2026-12-29T10:00".to_string(),
        temperature_2m: temp,
        apparent_temperature: apparent,
        relative_humidity_2m: humidity,
        precipitation: precip,
        rain: precip,
        showers: 0.0,
        snowfall: 0.0,
        weather_code: if precip > 0.0 { 61 } else { 1 },
        cloud_cover: 45.0,
        pressure_msl: 1016.0,
        wind_speed_10m: 14.5,
        wind_direction_10m: 135.0,
        wind_gusts_10m: 22.0,
        visibility: Some(12000.0),
        uv_index: Some(4.2),
        is_day: true,
    }
}

fn sample_weather_bundle(city: City, temp: f64, apparent: f64, precip: f64) -> WeatherBundle {
    let current = sample_current_weather(temp, apparent, 62.0, precip);
    let mut hourly = Vec::new();
    for h in 0..24 {
        let hour = (10 + h) % 24;
        let day = if 10 + h >= 24 { "2026-12-30" } else { "2026-12-29" };
        let prob = if h == 3 { 75.0 } else if h == 4 { 60.0 } else { 15.0 };
        let hr_precip = if h == 3 { 2.4 } else if h == 4 { 1.1 } else { 0.0 };
        hourly.push(HourlyForecastPoint {
            time: format!("{day}T{hour:02}:00"),
            temperature_2m: temp + ((h as f64 % 6.0) - 2.0) * 0.5,
            apparent_temperature: Some(apparent + ((h as f64 % 6.0) - 2.0) * 0.5),
            precipitation_probability: Some(prob),
            precipitation: Some(hr_precip),
            weather_code: if hr_precip > 0.0 { 61 } else { 2 },
            wind_speed_10m: Some(14.5),
            wind_direction_10m: Some(135.0),
            relative_humidity_2m: Some(62.0),
            uv_index: Some(if (10..=16).contains(&hour) { 4.2 } else { 0.0 }),
            visibility: Some(12000.0),
            is_day: (7..=17).contains(&hour),
        });
    }

    let daily = vec![
        DailyForecastPoint {
            date: "2026-12-29".to_string(),
            weather_code: 61,
            temperature_2m_max: temp + 3.8,
            temperature_2m_min: temp - 6.8,
            sunrise: Some("2026-12-29T07:35".to_string()),
            sunset: Some("2026-12-29T16:58".to_string()),
            uv_index_max: Some(4.5),
            precipitation_sum: Some(3.5),
            precipitation_probability_max: Some(75.0),
            wind_speed_10m_max: Some(22.0),
            wind_direction_10m_dominant: Some(135.0),
        },
        DailyForecastPoint {
            date: "2026-12-30".to_string(),
            weather_code: 1,
            temperature_2m_max: temp + 4.4,
            temperature_2m_min: temp - 5.6,
            sunrise: Some("2026-12-30T07:35".to_string()),
            sunset: Some("2026-12-30T16:59".to_string()),
            uv_index_max: Some(5.0),
            precipitation_sum: Some(0.0),
            precipitation_probability_max: Some(10.0),
            wind_speed_10m_max: Some(16.0),
            wind_direction_10m_dominant: Some(180.0),
        },
        DailyForecastPoint {
            date: "2026-12-31".to_string(),
            weather_code: 0,
            temperature_2m_max: temp + 5.1,
            temperature_2m_min: temp - 4.9,
            sunrise: Some("2026-12-31T07:36".to_string()),
            sunset: Some("2026-12-31T17:00".to_string()),
            uv_index_max: Some(5.2),
            precipitation_sum: Some(0.0),
            precipitation_probability_max: Some(5.0),
            wind_speed_10m_max: Some(12.0),
            wind_direction_10m_dominant: Some(210.0),
        },
    ];

    WeatherBundle {
        timezone: city.timezone.clone(),
        city,
        utc_offset_seconds: 28800,
        current,
        hourly,
        daily,
        air_quality: Some(AirQualityData {
            time: "2026-12-29T10:00".to_string(),
            european_aqi: Some(42.0),
            us_aqi: Some(58.0),
            pm2_5: Some(16.4),
            pm10: Some(28.2),
            carbon_monoxide: Some(310.0),
            nitrogen_dioxide: Some(18.5),
            ozone: Some(52.0),
            uv_index: Some(4.2),
            data_source: "open_meteo_air_quality".to_string(),
        }),
        data_source: "open_meteo".to_string(),
        from_cache: false,
        is_stale: false,
        fetched_at: "2026-12-29T02:00:00Z".to_string(),
        warning_message: None,
    }
}

fn sample_alert(city_id: i64, uid: &str, severity: &str, event: &str) -> WeatherAlert {
    WeatherAlert {
        id: 0,
        alert_uid: uid.to_string(),
        city_id,
        provider: "nws".to_string(),
        severity: severity.to_string(),
        urgency: "Expected".to_string(),
        certainty: "Likely".to_string(),
        event: event.to_string(),
        headline: format!("{event} issued for test region"),
        description: format!("Official test alert details for {event}."),
        instruction: Some("Stay indoors and monitor official advisories.".to_string()),
        area_desc: "Manhattan".to_string(),
        effective_at: Some("2026-12-29T08:00:00-05:00".to_string()),
        onset_at: Some("2026-12-29T09:00:00-05:00".to_string()),
        expires_at: Some("2026-12-29T20:00:00-05:00".to_string()),
        ends_at: Some("2026-12-29T21:00:00-05:00".to_string()),
        source_url: Some("https://api.weather.gov/alerts/test".to_string()),
        status: "active".to_string(),
        notified_at: None,
        fetched_at: Utc::now().to_rfc3339(),
    }
}

fn build_rich_rule_context() -> WeatherContextSnapshot {
    let beijing = sample_city_model(
        1,
        "Beijing",
        Some("北京"),
        "中国",
        "CN",
        "Beijing",
        39.9042,
        116.4074,
        "Asia/Shanghai",
    );
    let shanghai = sample_city_model(
        2,
        "Shanghai",
        Some("上海"),
        "中国",
        "CN",
        "Shanghai",
        31.2304,
        121.4737,
        "Asia/Shanghai",
    );

    let beijing_bundle = sample_weather_bundle(beijing.clone(), 18.6, 17.2, 0.4);
    let shanghai_bundle = sample_weather_bundle(shanghai, 24.3, 25.1, 0.0);

    let historical_days = vec![
        HistoricalWeatherDay {
            date: "2026-12-10".to_string(),
            temp_max: Some(25.1),
            temp_min: Some(13.4),
            temp_mean: Some(19.2),
            precipitation_sum: Some(0.0),
            rain_sum: Some(0.0),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(18.5),
            weather_code: Some(1),
            sunrise: Some("2026-12-10T07:20".to_string()),
            sunset: Some("2026-12-10T16:52".to_string()),
            data_source: "open_meteo_historical_reanalysis".to_string(),
        },
        HistoricalWeatherDay {
            date: "2026-12-11".to_string(),
            temp_max: Some(21.7),
            temp_min: Some(11.9),
            temp_mean: Some(16.8),
            precipitation_sum: Some(4.6),
            rain_sum: Some(4.6),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(26.0),
            weather_code: Some(61),
            sunrise: Some("2026-12-11T07:21".to_string()),
            sunset: Some("2026-12-11T16:52".to_string()),
            data_source: "open_meteo_historical_reanalysis".to_string(),
        },
    ];

    let local_records = vec![
        LocalWeatherRecord {
            id: 1,
            city_id: 1,
            recorded_at: "2026-12-28T09:00:00Z".to_string(),
            temperature: 16.5,
            apparent_temperature: Some(15.3),
            humidity: Some(55.0),
            precipitation: Some(0.0),
            wind_speed: Some(12.0),
            pressure: Some(1018.0),
            weather_code: Some(1),
            data_source: "local_runtime_cache".to_string(),
        },
        LocalWeatherRecord {
            id: 2,
            city_id: 1,
            recorded_at: "2026-12-29T02:00:00Z".to_string(),
            temperature: 18.6,
            apparent_temperature: Some(17.2),
            humidity: Some(62.0),
            precipitation: Some(0.4),
            wind_speed: Some(14.5),
            pressure: Some(1016.0),
            weather_code: Some(61),
            data_source: "local_runtime_cache".to_string(),
        },
    ];

    WeatherContextSnapshot {
        primary_city: beijing,
        weather: Some(beijing_bundle),
        active_alerts: vec![sample_alert(1, "test-alert-1", "Moderate", "Wind Advisory")],
        comparison_cities: vec![shanghai_bundle],
        historical_days,
        local_records,
        temperature_unit: "celsius".to_string(),
        wind_speed_unit: "kmh".to_string(),
    }
}

#[test]
fn test_sqlite_persistence_across_reopen() {
    let dir = tempdir().expect("create tempdir");
    let db_path = dir.path().join("weather_persist.sqlite");

    let today_str = Utc::now().format("%Y-%m-%d").to_string();
    let expected_shanghai_id: i64;
    let expected_ny_id: i64;
    let expected_conv_id: i64;

    {
        let db = Database::open_at(db_path.clone(), true).expect("open initial DB");
        assert!(db.is_portable());

        // Seeded default city (Beijing) exists automatically
        let initial_cities = db.list_cities().expect("list initial cities");
        assert_eq!(initial_cities.len(), 1);
        let beijing_id = initial_cities[0].id;

        // Add two more cities
        let shanghai = db
            .add_city(&sample_new_city(
                "Shanghai",
                Some("上海"),
                "中国",
                "CN",
                "Shanghai",
                31.2304,
                121.4737,
                "Asia/Shanghai",
                Some(true),
            ))
            .expect("add Shanghai");
        let new_york = db
            .add_city(&sample_new_city(
                "New York",
                Some("纽约"),
                "United States",
                "US",
                "New York",
                40.7128,
                -74.0060,
                "America/New_York",
                Some(false),
            ))
            .expect("add New York");

        expected_shanghai_id = shanghai.id;
        expected_ny_id = new_york.id;

        // Reorder cities: New York, Shanghai, Beijing
        let reordered = db
            .reorder_cities(&[new_york.id, shanghai.id, beijing_id])
            .expect("reorder cities");
        assert_eq!(reordered[0].id, new_york.id);
        assert_eq!(reordered[1].id, shanghai.id);
        assert_eq!(reordered[2].id, beijing_id);

        // Update settings thoroughly
        let custom_settings = UserSettings {
            language: "en-US".to_string(),
            temperature_unit: "fahrenheit".to_string(),
            wind_speed_unit: "mph".to_string(),
            auto_location_enabled: true,
            auto_refresh_minutes: 30,
            widget_size: "large".to_string(),
            widget_opacity: 0.84,
            always_on_top: false,
            position_locked: true,
            launch_at_startup: false,
            animations_enabled: false,
            reduce_motion: true,
            low_power_mode: true,
            notifications_enabled: true,
            alert_min_severity: "Severe".to_string(),
            ai_base_url: "https://example.invalid/v1".to_string(),
            ai_model: "gpt-4o-mini-persist".to_string(),
            ai_temperature: 0.65,
            window_mode: "detail".to_string(),
            window_x: Some(120),
            window_y: Some(80),
            window_width: Some(1280),
            window_height: Some(820),
        };
        db.save_settings(&custom_settings).expect("save settings");

        // Insert weather cache & radar cache
        db.upsert_weather_cache(
            shanghai.id,
            "weather_bundle",
            r#"{"temp":24.3,"source":"open_meteo"}"#,
            "open_meteo",
            900,
        )
        .expect("upsert weather cache");
        db.upsert_radar_cache(
            "rainviewer",
            "https://tilecache.rainviewer.com",
            1735448400,
            r#"{"past":[]}"#,
            300,
        )
        .expect("upsert radar cache");

        // Insert local runtime weather record
        let current = sample_current_weather(24.3, 25.0, 68.0, 0.2);
        let inserted = db
            .insert_weather_record_throttled(shanghai.id, &current, 0)
            .expect("insert local weather record");
        assert!(inserted);

        // Insert historical days
        let hist_days = vec![
            HistoricalWeatherDay {
                date: "2026-12-15".to_string(),
                temp_max: Some(14.5),
                temp_min: Some(6.2),
                temp_mean: Some(10.1),
                precipitation_sum: Some(1.4),
                rain_sum: Some(1.4),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(19.0),
                weather_code: Some(61),
                sunrise: Some("2026-12-15T06:48".to_string()),
                sunset: Some("2026-12-15T16:54".to_string()),
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
            HistoricalWeatherDay {
                date: "2026-12-16".to_string(),
                temp_max: Some(16.0),
                temp_min: Some(7.8),
                temp_mean: Some(11.9),
                precipitation_sum: Some(0.0),
                rain_sum: Some(0.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(14.0),
                weather_code: Some(1),
                sunrise: Some("2026-12-16T06:49".to_string()),
                sunset: Some("2026-12-16T16:55".to_string()),
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
        ];
        db.upsert_weather_history(shanghai.id, &hist_days)
            .expect("upsert historical days");

        // Insert weather alert
        let alert = sample_alert(new_york.id, "persist-alert-1", "Severe", "Winter Storm Warning");
        db.sync_weather_alerts(new_york.id, "nws", &[alert])
            .expect("sync weather alerts");

        // Create AI conversation and messages
        let conv = db
            .create_ai_conversation("上海出行规划", Some(shanghai.id))
            .expect("create AI conversation");
        expected_conv_id = conv.id;
        db.add_ai_message(conv.id, "user", "明天上海需要带伞吗？", "local_rule_engine", None)
            .expect("add user message");
        db.add_ai_message(
            conv.id,
            "assistant",
            "根据实时数据，建议携带折叠伞。",
            "local_rule_engine",
            Some(r#"{"city":"Shanghai"}"#),
        )
        .expect("add assistant message");

        // Explicitly drop Database handle to close SQLite connection completely
        drop(db);
    }

    // Reopen the SAME SQLite database file from disk
    let reopened = Database::open_at(db_path.clone(), true).expect("reopen DB");

    // 1. Verify cities, ordering, and default city
    let cities = reopened.list_cities().expect("list cities after reopen");
    assert_eq!(cities.len(), 3);
    assert_eq!(cities[0].id, expected_ny_id);
    assert_eq!(cities[0].name, "New York");
    assert_eq!(cities[1].id, expected_shanghai_id);
    assert_eq!(cities[1].name, "Shanghai");
    assert!(cities[1].is_default, "Shanghai should remain default city");
    assert!(!cities[0].is_default);
    assert!(!cities[2].is_default);

    // 2. Verify all settings survived intact
    let settings = reopened.get_settings().expect("get settings after reopen");
    assert_eq!(settings.language, "en-US");
    assert_eq!(settings.temperature_unit, "fahrenheit");
    assert_eq!(settings.wind_speed_unit, "mph");
    assert!(settings.auto_location_enabled);
    assert_eq!(settings.auto_refresh_minutes, 30);
    assert_eq!(settings.widget_size, "large");
    assert!((settings.widget_opacity - 0.84).abs() < 1e-6);
    assert!(!settings.always_on_top);
    assert!(settings.position_locked);
    assert!(!settings.animations_enabled);
    assert!(settings.reduce_motion);
    assert!(settings.low_power_mode);
    assert_eq!(settings.alert_min_severity, "Severe");
    assert_eq!(settings.ai_base_url, "https://example.invalid/v1");
    assert_eq!(settings.ai_model, "gpt-4o-mini-persist");
    assert!((settings.ai_temperature - 0.65).abs() < 1e-5);
    assert_eq!(settings.window_mode, "detail");
    assert_eq!(settings.window_x, Some(120));
    assert_eq!(settings.window_y, Some(80));
    assert_eq!(settings.window_width, Some(1280));
    assert_eq!(settings.window_height, Some(820));

    // 3. Verify weather cache & radar cache survived
    let cache = reopened
        .get_weather_cache(expected_shanghai_id, "weather_bundle")
        .expect("read weather cache")
        .expect("weather cache entry must exist");
    assert_eq!(cache.0, r#"{"temp":24.3,"source":"open_meteo"}"#);
    assert_eq!(cache.1, "open_meteo");

    let radar_cache = reopened
        .get_radar_cache("rainviewer")
        .expect("read radar cache")
        .expect("radar cache entry must exist");
    assert_eq!(radar_cache.0, "https://tilecache.rainviewer.com");
    assert_eq!(radar_cache.1, 1735448400);

    // 4. Verify local weather records survived
    let records = reopened
        .list_weather_records(expected_shanghai_id, "2020-01-01", &today_str)
        .expect("list local records");
    assert_eq!(records.len(), 1);
    assert!((records[0].temperature - 24.3).abs() < 1e-6);
    assert_eq!(records[0].data_source, "local_runtime_cache");

    // 5. Verify historical weather days survived
    let history = reopened
        .list_weather_history(expected_shanghai_id, "2026-12-15", "2026-12-16")
        .expect("list weather history");
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].date, "2026-12-15");
    assert_eq!(history[0].temp_max, Some(14.5));
    assert_eq!(history[1].date, "2026-12-16");
    assert_eq!(history[1].data_source, "open_meteo_historical_reanalysis");

    // 6. Verify weather alerts survived
    let (active_alerts, resolved_alerts) = reopened
        .list_weather_alerts(expected_ny_id)
        .expect("list weather alerts");
    assert_eq!(active_alerts.len(), 1);
    assert!(resolved_alerts.is_empty());
    assert_eq!(active_alerts[0].alert_uid, "persist-alert-1");
    assert_eq!(active_alerts[0].event, "Winter Storm Warning");

    // 7. Verify AI conversation and messages survived
    let conversations = reopened
        .list_ai_conversations()
        .expect("list AI conversations");
    assert_eq!(conversations.len(), 1);
    assert_eq!(conversations[0].id, expected_conv_id);
    assert_eq!(conversations[0].title, "上海出行规划");
    assert_eq!(conversations[0].city_id, Some(expected_shanghai_id));

    let messages = reopened
        .list_ai_messages(expected_conv_id)
        .expect("list AI messages");
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[0].role, "user");
    assert_eq!(messages[0].content, "明天上海需要带伞吗？");
    assert_eq!(messages[1].role, "assistant");
    assert_eq!(messages[1].content, "根据实时数据，建议携带折叠伞。");
    assert_eq!(
        messages[1].weather_context_json.as_deref(),
        Some(r#"{"city":"Shanghai"}"#)
    );

    // 8. Verify database metadata info
    let info = reopened.get_database_info().expect("get database info");
    assert_eq!(info.city_count, 3);
    assert_eq!(info.cache_count, 2); // 1 weather_cache + 1 radar_cache
    assert_eq!(info.history_count, 2);
    assert_eq!(info.record_count, 1);
    assert_eq!(info.alert_count, 1);
    assert!(info.schema_version >= 1);
    assert!(info.size_bytes > 0);
}

#[test]
fn test_sqlite_backup_and_restore() {
    let dir = tempdir().expect("create tempdir");
    let live_path = dir.path().join("live_weather.sqlite");
    let backup_path = dir.path().join("backups").join("weather_backup.sqlite");

    let db = Database::open_at(live_path.clone(), true).expect("open live DB");

    // Add custom city Tokyo and save distinctive settings
    let tokyo = db
        .add_city(&sample_new_city(
            "Tokyo",
            Some("东京"),
            "Japan",
            "JP",
            "Tokyo",
            35.6762,
            139.6503,
            "Asia/Tokyo",
            Some(true),
        ))
        .expect("add Tokyo");

    let mut original_settings = db.get_settings().expect("get initial settings");
    original_settings.temperature_unit = "fahrenheit".to_string();
    original_settings.widget_opacity = 0.77;
    original_settings.ai_model = "backup-preserved-model".to_string();
    db.save_settings(&original_settings)
        .expect("save original settings");

    let conv = db
        .create_ai_conversation("东京旅行记录", Some(tokyo.id))
        .expect("create conversation");
    db.add_ai_message(conv.id, "user", "东京天气如何？", "local_rule_engine", None)
        .expect("add message");

    // Backup to target file
    let backed_up = db.backup_to(&backup_path).expect("backup DB");
    assert_eq!(backed_up, backup_path);
    assert!(backup_path.exists());
    assert!(
        std::fs::metadata(&backup_path)
            .expect("backup metadata")
            .len()
            > 0
    );

    // Mutate live DB: delete Tokyo, add London, mutate settings, delete conversation
    db.delete_city(tokyo.id).expect("delete Tokyo in live DB");
    let london = db
        .add_city(&sample_new_city(
            "London",
            Some("伦敦"),
            "United Kingdom",
            "GB",
            "England",
            51.5072,
            -0.1276,
            "Europe/London",
            Some(false),
        ))
        .expect("add London in live DB");

    let mut mutated_settings = db.get_settings().expect("get settings before mutate");
    mutated_settings.temperature_unit = "celsius".to_string();
    mutated_settings.widget_opacity = 0.99;
    mutated_settings.ai_model = "mutated-model".to_string();
    db.save_settings(&mutated_settings)
        .expect("save mutated settings");
    db.delete_ai_conversation(conv.id)
        .expect("delete conversation in live DB");

    // Confirm mutations took effect in live DB
    let mutated_cities = db.list_cities().expect("list mutated cities");
    assert!(
        !mutated_cities.iter().any(|c| c.name == "Tokyo"),
        "Tokyo should be deleted before restore"
    );
    assert!(
        mutated_cities.iter().any(|c| c.id == london.id),
        "London should exist before restore"
    );
    assert!(db.list_ai_conversations().expect("list convs").is_empty());

    // Restore from backup file
    let restored_info = db
        .restore_from(&backup_path)
        .expect("restore DB from backup");
    assert_eq!(restored_info.city_count, 2); // Seeded Beijing + Tokyo

    // Verify original state is completely restored
    let restored_cities = db.list_cities().expect("list restored cities");
    assert!(
        restored_cities
            .iter()
            .any(|c| c.name == "Tokyo" && c.is_default),
        "Tokyo must be restored as default city"
    );
    assert!(
        !restored_cities.iter().any(|c| c.name == "London"),
        "Mutated city London must be gone after restore"
    );

    let restored_settings = db.get_settings().expect("get restored settings");
    assert_eq!(restored_settings.temperature_unit, "fahrenheit");
    assert!((restored_settings.widget_opacity - 0.77).abs() < 1e-6);
    assert_eq!(restored_settings.ai_model, "backup-preserved-model");

    let restored_convs = db
        .list_ai_conversations()
        .expect("list restored conversations");
    assert_eq!(restored_convs.len(), 1);
    assert_eq!(restored_convs[0].title, "东京旅行记录");

    // Reopen from disk to prove restored data is durable
    drop(db);
    let reopened = Database::open_at(live_path, true).expect("reopen restored DB");
    assert!(reopened
        .list_cities()
        .expect("list cities")
        .iter()
        .any(|c| c.name == "Tokyo"));
    assert_eq!(
        reopened.get_settings().expect("get settings").ai_model,
        "backup-preserved-model"
    );
}

#[test]
fn test_sqlite_cache_expiry_and_clear() {
    let dir = tempdir().expect("create tempdir");
    let db = Database::open_at(dir.path().join("cache_test.sqlite"), true).expect("open DB");
    let city_id = db.list_cities().expect("list cities")[0].id;

    // 1. Insert cache with 600s TTL and verify exact timestamp calculation
    let payload = r#"{"current":{"temperature2m":21.5}}"#;
    db.upsert_weather_cache(city_id, "weather_bundle", payload, "open_meteo", 600)
        .expect("upsert weather_bundle cache");

    let (stored_payload, data_source, fetched_at_str, expires_at_str) = db
        .get_weather_cache(city_id, "weather_bundle")
        .expect("get weather_bundle cache")
        .expect("cache row must exist");

    assert_eq!(stored_payload, payload);
    assert_eq!(data_source, "open_meteo");

    let fetched_at = DateTime::parse_from_rfc3339(&fetched_at_str)
        .expect("parse fetched_at")
        .with_timezone(&Utc);
    let expires_at = DateTime::parse_from_rfc3339(&expires_at_str)
        .expect("parse expires_at")
        .with_timezone(&Utc);

    let ttl_diff = expires_at.signed_duration_since(fetched_at);
    assert_eq!(
        ttl_diff,
        Duration::seconds(600),
        "expires_at should be exactly fetched_at + 600s"
    );
    assert!(expires_at > Utc::now(), "600s TTL entry must not be expired yet");

    // 2. Insert an immediately expiring cache entry (TTL = 0)
    db.upsert_weather_cache(
        city_id,
        "expired_bundle",
        r#"{"stale":true}"#,
        "open_meteo",
        0,
    )
    .expect("upsert expired_bundle cache");

    let (_, _, exp_fetched_str, exp_expires_str) = db
        .get_weather_cache(city_id, "expired_bundle")
        .expect("get expired_bundle")
        .expect("expired_bundle must exist");
    let exp_fetched = DateTime::parse_from_rfc3339(&exp_fetched_str)
        .expect("parse exp_fetched")
        .with_timezone(&Utc);
    let exp_expires = DateTime::parse_from_rfc3339(&exp_expires_str)
        .expect("parse exp_expires")
        .with_timezone(&Utc);
    assert_eq!(exp_expires, exp_fetched, "0s TTL expires immediately at fetched_at");
    assert!(
        exp_expires <= Utc::now() + Duration::seconds(1),
        "0s TTL entry should be expired"
    );

    // 3. Also insert a radar cache entry
    db.upsert_radar_cache(
        "rainviewer",
        "https://tilecache.rainviewer.com",
        1735448400,
        r#"{"frames":[]}"#,
        300,
    )
    .expect("upsert radar cache");
    assert!(db
        .get_radar_cache("rainviewer")
        .expect("get radar cache")
        .is_some());

    // 4. Clear cache and verify all weather_cache + radar_cache rows are removed
    let removed_count = db.clear_weather_cache().expect("clear weather cache");
    assert_eq!(removed_count, 3, "should clear 2 weather_cache + 1 radar_cache");

    assert!(db
        .get_weather_cache(city_id, "weather_bundle")
        .expect("get weather_bundle after clear")
        .is_none());
    assert!(db
        .get_weather_cache(city_id, "expired_bundle")
        .expect("get expired_bundle after clear")
        .is_none());
    assert!(db
        .get_radar_cache("rainviewer")
        .expect("get radar_cache after clear")
        .is_none());
}

#[test]
fn test_alerts_dedup_and_resolution_lifecycle() {
    let dir = tempdir().expect("create tempdir");
    let db = Database::open_at(dir.path().join("alerts_test.sqlite"), true).expect("open DB");

    let ny = db
        .add_city(&sample_new_city(
            "New York",
            Some("纽约"),
            "United States",
            "US",
            "New York",
            40.7128,
            -74.0060,
            "America/New_York",
            Some(false),
        ))
        .expect("add New York");

    // Verify severity threshold helper
    assert!(meets_min_severity("Extreme", "Severe"));
    assert!(meets_min_severity("Severe", "Moderate"));
    assert!(meets_min_severity("Moderate", "Moderate"));
    assert!(!meets_min_severity("Minor", "Moderate"));
    assert!(!meets_min_severity("Unknown", "Minor"));

    let alert_1 = sample_alert(ny.id, "urn:test:nws:alert-1", "Severe", "Winter Storm Warning");
    let alert_2 = sample_alert(ny.id, "urn:test:nws:alert-2", "Moderate", "Wind Advisory");

    // Step 1: First sync of 2 alerts -> both active and both unnotified
    let (active_1, resolved_1, unnotified_1) = db
        .sync_weather_alerts(ny.id, "nws", &[alert_1.clone(), alert_2.clone()])
        .expect("first sync");
    assert_eq!(active_1.len(), 2);
    assert!(resolved_1.is_empty());
    assert_eq!(unnotified_1.len(), 2);

    // Step 2: Mark both alerts as notified
    let uids: Vec<String> = unnotified_1.iter().map(|a| a.alert_uid.clone()).collect();
    db.mark_alerts_notified(&uids)
        .expect("mark alerts notified");

    // Step 3: Re-sync the exact same 2 alerts (incoming still has notified_at = None)
    // Deduplication must preserve notified_at and yield 0 newly unnotified alerts!
    let (active_2, resolved_2, unnotified_2) = db
        .sync_weather_alerts(ny.id, "nws", &[alert_1.clone(), alert_2.clone()])
        .expect("second sync (dedup)");
    assert_eq!(active_2.len(), 2);
    assert!(resolved_2.is_empty());
    assert!(
        unnotified_2.is_empty(),
        "already-notified alerts must not trigger duplicate notifications"
    );
    assert!(active_2.iter().all(|a| a.notified_at.is_some()));

    // Step 4: Sync only alert_1 -> alert_2 disappears from live feed and transitions to resolved
    let (active_3, resolved_3, unnotified_3) = db
        .sync_weather_alerts(ny.id, "nws", &[alert_1])
        .expect("third sync (resolution)");
    assert_eq!(active_3.len(), 1);
    assert_eq!(active_3[0].alert_uid, "urn:test:nws:alert-1");
    assert_eq!(active_3[0].status, "active");

    assert_eq!(resolved_3.len(), 1);
    assert_eq!(resolved_3[0].alert_uid, "urn:test:nws:alert-2");
    assert_eq!(resolved_3[0].status, "resolved");
    assert!(unnotified_3.is_empty());

    // Step 5: Verify persisted state via list_weather_alerts
    let (persisted_active, persisted_resolved) = db
        .list_weather_alerts(ny.id)
        .expect("list persisted alerts");
    assert_eq!(persisted_active.len(), 1);
    assert_eq!(persisted_resolved.len(), 1);
    assert_eq!(persisted_resolved[0].status, "resolved");
}

#[test]
fn test_local_rule_engine_all_nine_intents() {
    let ctx = build_rich_rule_context();

    // Every intent paired with a realistic prompt and grounded assertions from `ctx`
    let cases: [(&str, &str, &[&str]); 9] = [
        ("summary", "总结一下今天天气", &["北京", "18.6°C", "17.2°C", "22.4°C", "11.8°C"]),
        ("clothing", "今天穿什么衣服合适？", &["北京", "18.6°C", "17.2°C"]),
        ("commute", "今天上下班通勤出行需要注意什么？", &["北京", "0.4 mm", "75%", "14.5 km/h", "12.0 km", "Wind Advisory"]),
        ("exercise", "适合户外跑步运动吗？", &["北京", "18.6°C", "58"]),
        ("laundry", "今天适合洗晒衣服吗？", &["北京", "62%", "14.5 km/h"]),
        ("rain_risk", "未来24小时降雨风险大吗？", &["北京", "0.4 mm", "75%"]),
        ("compare", "对比北京和上海天气", &["北京", "上海", "18.6°C", "24.3°C"]),
        ("travel", "帮我做未来旅行天气规划", &["北京", "11.8°C", "23.7°C"]),
        (
            "history",
            "查询历史天气记录",
            &["北京", "2026-12-10", "25.1°C", "13.4°C", "再分析", "本地"],
        ),
    ];

    for (intent, prompt, expected_tokens) in cases {
        let output = generate_local_advice(prompt, Some(intent), &ctx);
        assert!(
            output.contains(LOCAL_RULE_ENGINE_BADGE),
            "intent '{intent}' must clearly display local rule engine mode badge"
        );
        assert!(
            output.contains("本地规则引擎模式"),
            "intent '{intent}' must mention local rule mode"
        );
        for token in expected_tokens {
            assert!(
                output.contains(token),
                "intent '{intent}' output must be grounded in real snapshot value '{token}'. Actual output:\n{output}"
            );
        }
    }

    // Verify missing weather context never fabricates temperatures
    let empty_ctx = WeatherContextSnapshot {
        primary_city: ctx.primary_city.clone(),
        weather: None,
        active_alerts: vec![],
        comparison_cities: vec![],
        historical_days: vec![],
        local_records: vec![],
        temperature_unit: "celsius".to_string(),
        wind_speed_unit: "kmh".to_string(),
    };
    let missing_output = generate_local_advice("总结一下今天天气", Some("summary"), &empty_ctx);
    assert!(missing_output.contains(LOCAL_RULE_ENGINE_BADGE));
    assert!(missing_output.contains("尚未获取到"));
    assert!(
        !missing_output.contains("°C"),
        "must never fabricate temperature values when weather data is absent"
    );
}

#[tokio::test]
async fn test_live_open_meteo_forecast_air_quality_geocoding_historical() {
    let provider = OpenMeteoProvider::new();

    // 1. Live Forecast for Beijing (39.9042, 116.4074)
    let forecast = provider
        .fetch_forecast(39.9042, 116.4074)
        .await
        .expect("live Open-Meteo forecast for Beijing should succeed");
    assert!(!forecast.timezone.is_empty());
    assert!(!forecast.current.time.is_empty());
    assert!(forecast.current.temperature_2m.is_finite());
    assert!(
        (-60.0..=60.0).contains(&forecast.current.temperature_2m),
        "Beijing temperature should be physically plausible, got {}",
        forecast.current.temperature_2m
    );
    assert!(forecast.current.apparent_temperature.is_finite());
    assert!((0.0..=100.0).contains(&forecast.current.relative_humidity_2m));
    assert!(forecast.current.pressure_msl > 800.0 && forecast.current.pressure_msl < 1100.0);
    assert!(forecast.current.wind_speed_10m >= 0.0);
    assert!(
        forecast.hourly.len() >= 24,
        "expected >= 24 hourly points, got {}",
        forecast.hourly.len()
    );
    assert_eq!(
        forecast.daily.len(),
        16,
        "expected 16-day daily forecast from Open-Meteo"
    );
    for day in &forecast.daily {
        assert!(!day.date.is_empty());
        assert!(day.temperature_2m_max >= day.temperature_2m_min);
    }

    // 2. Live Air Quality for Beijing
    let air_quality = provider
        .fetch_air_quality(39.9042, 116.4074)
        .await
        .expect("live Open-Meteo air quality for Beijing should succeed");
    assert_eq!(air_quality.data_source, "open_meteo_air_quality");
    assert!(!air_quality.time.is_empty());
    assert!(
        air_quality.us_aqi.is_some()
            || air_quality.european_aqi.is_some()
            || air_quality.pm2_5.is_some()
            || air_quality.pm10.is_some(),
        "air quality response should include real AQI or particulate metrics"
    );

    // 3. Live Geocoding for "Beijing" and "上海"
    let beijing_hits = provider
        .search_cities("Beijing", Some("en"))
        .await
        .expect("geocoding for 'Beijing' should succeed");
    assert!(!beijing_hits.is_empty(), "geocoding 'Beijing' returned no results");
    assert!(
        beijing_hits
            .iter()
            .any(|c| c.country_code.eq_ignore_ascii_case("CN")
                && (c.latitude - 39.9).abs() < 1.0
                && (c.longitude - 116.4).abs() < 1.0),
        "geocoding 'Beijing' should include Beijing, China"
    );

    let shanghai_hits = provider
        .search_cities("上海", Some("zh"))
        .await
        .expect("geocoding for '上海' should succeed");
    assert!(!shanghai_hits.is_empty(), "geocoding '上海' returned no results");
    assert!(
        shanghai_hits
            .iter()
            .any(|c| c.country_code.eq_ignore_ascii_case("CN")
                && (c.latitude - 31.2).abs() < 1.0
                && (c.longitude - 121.5).abs() < 1.0),
        "geocoding '上海' should include Shanghai, China"
    );

    // 4. Live Historical Archive (7 days ending 10 days ago)
    let today = Local::now().date_naive();
    let end_date = today - Duration::days(10);
    let start_date = end_date - Duration::days(6);
    let start_str = start_date.format("%Y-%m-%d").to_string();
    let end_str = end_date.format("%Y-%m-%d").to_string();

    let historical_days = provider
        .fetch_historical(39.9042, 116.4074, &start_str, &end_str)
        .await
        .expect("live Open-Meteo historical archive should succeed");
    assert_eq!(
        historical_days.len(),
        7,
        "expected exactly 7 days for {start_str}..={end_str}"
    );
    for day in &historical_days {
        assert_eq!(day.data_source, "open_meteo_historical_reanalysis");
        assert!(day.temp_max.is_some(), "missing temp_max for {}", day.date);
        assert!(day.temp_min.is_some(), "missing temp_min for {}", day.date);
    }
}

#[tokio::test]
async fn test_live_rainviewer_manifest() {
    let provider = RainViewerProvider::new();
    let manifest = provider
        .fetch_manifest()
        .await
        .expect("live RainViewer manifest fetch should succeed");

    assert_eq!(manifest.provider, "rainviewer");
    assert!(!manifest.host.is_empty(), "RainViewer host must be non-empty");
    assert!(
        manifest.host.starts_with("https://") || manifest.host.starts_with("http://"),
        "RainViewer host must be a valid HTTP(S) origin: {}",
        manifest.host
    );
    assert!(
        !manifest.past_frames.is_empty(),
        "RainViewer past_frames must be non-empty"
    );
    assert_eq!(manifest.max_zoom, 7);
    assert_eq!(manifest.attribution, "Weather Radar by RainViewer");
    assert!(!manifest.from_cache);
    assert!(!manifest.free_tier_notice.is_empty());

    for frame in &manifest.past_frames {
        assert!(frame.time > 0);
        assert!(!frame.path.is_empty());
        assert!(
            frame.tile_url_template.starts_with(&manifest.host),
            "tile_url_template '{}' must dynamically start with host '{}'",
            frame.tile_url_template,
            manifest.host
        );
        assert!(frame.tile_url_template.contains(&frame.path));
        assert!(frame.tile_url_template.contains("{z}/{x}/{y}"));
    }

    assert!(
        manifest
            .past_frames
            .windows(2)
            .all(|pair| pair[0].time <= pair[1].time),
        "past_frames must be chronologically ordered"
    );
}

#[tokio::test]
async fn test_rainviewer_invalid_endpoint_returns_error_not_fake_data() {
    let provider = RainViewerProvider::with_endpoint("http://127.0.0.1:1/bad".to_string());
    let result = provider.fetch_manifest().await;
    assert!(
        result.is_err(),
        "unreachable RainViewer endpoint must return Err, never fake frames"
    );
    assert!(matches!(
        result.unwrap_err(),
        AppError::ExternalService(_)
    ));
}

#[tokio::test]
async fn test_live_nws_alerts_us_and_non_us_unsupported() {
    let registry = AlertProviderRegistry::new();
    assert_eq!(
        registry.registered_provider_ids(),
        vec!["nws", "cma", "jma", "meteoalarm"]
    );

    // 1. US city (New York) -> live NWS support
    let new_york = sample_city_model(
        101,
        "New York",
        Some("纽约"),
        "United States",
        "US",
        "New York",
        40.7128,
        -74.0060,
        "America/New_York",
    );
    let ny_outcome = registry
        .fetch_for_city(&new_york)
        .await
        .expect("live NWS alerts request for New York should succeed");
    assert!(ny_outcome.supported, "US location must be supported by NWS");
    assert_eq!(ny_outcome.provider_id, "nws");
    assert!(
        ny_outcome.provider_name.contains("NWS"),
        "provider_name should identify NWS: {}",
        ny_outcome.provider_name
    );
    assert!(!ny_outcome.coverage_notice.is_empty());
    for alert in &ny_outcome.alerts {
        assert_eq!(alert.provider, "nws");
        assert_eq!(alert.city_id, new_york.id);
        assert!(!alert.alert_uid.is_empty());
        assert!(!alert.event.is_empty());
        assert_eq!(alert.status, "active");
    }

    // 2. China city (Beijing, CN) -> live CMA/NMC support
    let beijing = sample_city_model(
        102,
        "Beijing",
        Some("北京"),
        "中国",
        "CN",
        "Beijing",
        39.9042,
        116.4074,
        "Asia/Shanghai",
    );
    let bj_outcome = registry
        .fetch_for_city(&beijing)
        .await
        .expect("live CMA alerts request for Beijing should succeed");
    assert!(bj_outcome.supported, "CN location must be supported by CMA");
    assert_eq!(bj_outcome.provider_id, "cma");
    assert!(
        bj_outcome.provider_name.contains("CMA"),
        "provider_name should identify CMA: {}",
        bj_outcome.provider_name
    );
    assert!(!bj_outcome.coverage_notice.is_empty());
    for alert in &bj_outcome.alerts {
        assert_eq!(alert.provider, "cma");
        assert_eq!(alert.city_id, beijing.id);
        assert!(alert.alert_uid.starts_with("cma:"));
        assert!(!alert.event.is_empty());
        assert_eq!(alert.status, "active");
    }

    // 3. Japan city (Tokyo, JP) -> live JMA support
    let tokyo = sample_city_model(
        103,
        "Tokyo",
        Some("东京"),
        "Japan",
        "JP",
        "Tokyo",
        35.6762,
        139.6503,
        "Asia/Tokyo",
    );
    let tokyo_outcome = registry
        .fetch_for_city(&tokyo)
        .await
        .expect("live JMA alerts request for Tokyo should succeed");
    assert!(tokyo_outcome.supported, "JP location must be supported by JMA");
    assert_eq!(tokyo_outcome.provider_id, "jma");
    assert!(
        tokyo_outcome.provider_name.contains("JMA"),
        "provider_name should identify JMA: {}",
        tokyo_outcome.provider_name
    );
    for alert in &tokyo_outcome.alerts {
        assert_eq!(alert.provider, "jma");
        assert_eq!(alert.city_id, tokyo.id);
        assert!(alert.alert_uid.starts_with("jma:"));
        assert!(!alert.event.is_empty());
        assert_eq!(alert.status, "active");
    }

    // 4. Europe city (Berlin, DE) -> live MeteoAlarm support
    let berlin = sample_city_model(
        104,
        "Berlin",
        Some("柏林"),
        "Germany",
        "DE",
        "Berlin",
        52.5200,
        13.4050,
        "Europe/Berlin",
    );
    let berlin_outcome = registry
        .fetch_for_city(&berlin)
        .await
        .expect("live MeteoAlarm alerts request for Berlin should succeed");
    assert!(
        berlin_outcome.supported,
        "DE location must be supported by MeteoAlarm"
    );
    assert_eq!(berlin_outcome.provider_id, "meteoalarm");
    assert!(
        berlin_outcome.provider_name.contains("MeteoAlarm"),
        "provider_name should identify MeteoAlarm: {}",
        berlin_outcome.provider_name
    );
    for alert in &berlin_outcome.alerts {
        assert_eq!(alert.provider, "meteoalarm");
        assert_eq!(alert.city_id, berlin.id);
        assert!(alert.alert_uid.starts_with("meteoalarm:"));
        assert!(!alert.event.is_empty());
        assert_eq!(alert.status, "active");
    }

    // 5. Uncovered country (São Paulo, BR) -> honest unsupported status with 0 fabricated alerts
    let sao_paulo = sample_city_model(
        105,
        "Sao Paulo",
        Some("圣保罗"),
        "Brazil",
        "BR",
        "Sao Paulo",
        -23.5505,
        -46.6333,
        "America/Sao_Paulo",
    );
    let br_outcome = registry
        .fetch_for_city(&sao_paulo)
        .await
        .expect("unsupported region should return clean outcome without error");
    assert!(
        !br_outcome.supported,
        "BR location must report supported == false"
    );
    assert_eq!(br_outcome.provider_id, "unsupported");
    assert!(
        br_outcome.coverage_notice.contains("暂未接入")
            || br_outcome.coverage_notice.contains("不会伪造"),
        "unsupported region must explain coverage clearly: {}",
        br_outcome.coverage_notice
    );
    assert!(
        br_outcome.alerts.is_empty(),
        "unsupported region must never fabricate alerts"
    );
}

#[tokio::test]
async fn test_ai_provider_unreachable_endpoint_fails_cleanly_without_leaking_key() {
    let provider = AiProvider::new();
    let secret_key = "sk-secret-do-not-leak-12345";

    // Non-destructive verification that secrets module is reachable and never panics
    let _has_key = secrets::has_ai_api_key();

    // 1. test_connection against unreachable endpoint
    match provider
        .test_connection("http://127.0.0.1:1/v1", "test-model", secret_key)
        .await
    {
        Ok(res) => {
            assert!(
                !res.ok,
                "test_connection against unreachable endpoint must return ok == false"
            );
            assert!(!res.message.is_empty());
            assert!(
                !res.message.contains(secret_key),
                "test_connection message must never leak the API key: {}",
                res.message
            );
            assert!(
                !res.message.contains("do-not-leak"),
                "test_connection message must never leak any secret fragment: {}",
                res.message
            );
        }
        Err(err) => {
            let msg = err.to_string();
            assert!(
                !msg.contains(secret_key),
                "test_connection error must never leak the API key: {msg}"
            );
            assert!(
                !msg.contains("do-not-leak"),
                "test_connection error must never leak any secret fragment: {msg}"
            );
        }
    }

    // 2. chat_with_context against unreachable endpoint must return Err without leaking API key
    let ctx = build_rich_rule_context();
    let chat_err = provider
        .chat_with_context(
            "http://127.0.0.1:1/v1",
            "test-model",
            0.4,
            secret_key,
            "今天北京穿什么合适？",
            &[],
            &ctx,
        )
        .await
        .expect_err("chat_with_context against unreachable endpoint must return Err");
    let chat_err_msg = chat_err.to_string();
    assert!(
        !chat_err_msg.contains(secret_key),
        "chat_with_context error must never leak the API key: {chat_err_msg}"
    );
    assert!(
        !chat_err_msg.contains("do-not-leak"),
        "chat_with_context error must never leak any secret fragment: {chat_err_msg}"
    );
}
