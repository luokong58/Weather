pub mod v2;

use crate::error::{AppError, AppResult};
use crate::models::{
    AiConversation, AiMessage, City, CurrentWeather, DatabaseInfo, HistoricalWeatherDay,
    LocalWeatherRecord, NewCityInput, UserSettings, WeatherAlert,
};
use chrono::{DateTime, Duration, NaiveDate, SecondsFormat, Utc};
use rusqlite::{backup::Backup, params, Connection, OpenFlags, OptionalExtension, Row};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration as StdDuration;
use tracing::{debug, info, warn};

const MIGRATIONS: &[(i32, &str, &str)] = &[
    (1, "001_init", include_str!("../../migrations/001_init.sql")),
    (
        2,
        "002_v150_intelligence",
        include_str!("../../migrations/002_v150_intelligence.sql"),
    ),
    (
        3,
        "003_v200_environment",
        include_str!("../../migrations/003_v200_environment.sql"),
    ),
];

const CITIES_SEEDED_KEY: &str = "cities_seeded";
const DEFAULT_APP_DIR: &str = "com.weather.desktop";
const DEFAULT_DB_FILENAME: &str = "weather.db";
const PORTABLE_DATA_DIR: &str = "WeatherData";
const PORTABLE_FLAG_FILENAME: &str = "portable.flag";

pub struct Database {
    conn: Mutex<Connection>,
    db_path: PathBuf,
    is_portable: bool,
}

pub fn resolve_db_path() -> AppResult<(PathBuf, bool)> {
    let env_override = env::var("WEATHER_DB_PATH").ok();
    let args: Vec<String> = env::args().collect();
    let exe_path = env::current_exe().ok();
    let appdata = env::var("APPDATA")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env::var("LOCALAPPDATA").ok().filter(|s| !s.trim().is_empty()))
        .or_else(|| env::var("HOME").ok().filter(|s| !s.trim().is_empty()));

    let (path, is_portable) =
        resolve_db_path_from(env_override, &args, exe_path.as_deref(), appdata)?;

    ensure_parent_dir(&path)?;
    Ok((path, is_portable))
}

fn resolve_db_path_from(
    env_override: Option<String>,
    args: &[String],
    exe_path: Option<&Path>,
    appdata: Option<String>,
) -> AppResult<(PathBuf, bool)> {
    if let Some(custom) = env_override {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return Ok((PathBuf::from(trimmed), false));
        }
    }

    let has_portable_arg = args.iter().any(|arg| arg.eq_ignore_ascii_case("--portable"));
    let exe_has_portable_name = exe_path
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .map(|name| name.to_ascii_lowercase().contains("portable"))
        .unwrap_or(false);
    let exe_dir = exe_path.and_then(|p| p.parent()).map(Path::to_path_buf);
    let has_portable_flag = exe_dir
        .as_ref()
        .map(|dir| dir.join(PORTABLE_FLAG_FILENAME).exists())
        .unwrap_or(false);

    if has_portable_arg || exe_has_portable_name || has_portable_flag {
        let base_dir = match exe_dir {
            Some(dir) => dir,
            None => env::current_dir()?,
        };
        let path = base_dir.join(PORTABLE_DATA_DIR).join(DEFAULT_DB_FILENAME);
        return Ok((path, true));
    }

    if let Some(appdata_dir) = appdata {
        let path = PathBuf::from(appdata_dir)
            .join(DEFAULT_APP_DIR)
            .join(DEFAULT_DB_FILENAME);
        return Ok((path, false));
    }

    let fallback_dir = env::current_dir()?;
    Ok((
        fallback_dir.join(PORTABLE_DATA_DIR).join(DEFAULT_DB_FILENAME),
        false,
    ))
}

fn ensure_parent_dir(path: &Path) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    Ok(())
}

fn format_utc(dt: DateTime<Utc>) -> String {
    dt.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn now_rfc3339() -> String {
    format_utc(Utc::now())
}

fn configure_pragmas(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

fn run_migrations(conn: &mut Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );",
    )?;

    for &(version, name, sql) in MIGRATIONS {
        let applied: i64 = conn.query_row(
            "SELECT COUNT(1) FROM schema_migrations WHERE version = ?1",
            params![version],
            |row| row.get(0),
        )?;

        if applied == 0 {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            tx.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at)
                 VALUES (?1, ?2, ?3)",
                params![version, name, now_rfc3339()],
            )?;
            tx.commit()?;
            info!(version, name, "Applied SQLite database migration");
        }
    }

    Ok(())
}

fn seed_default_city_if_needed(conn: &mut Connection) -> AppResult<()> {
    let tx = conn.transaction()?;

    let city_count: i64 = tx.query_row("SELECT COUNT(1) FROM cities", [], |row| row.get(0))?;
    let seeded_flag: i64 = tx.query_row(
        "SELECT COUNT(1) FROM user_settings WHERE key = ?1",
        params![CITIES_SEEDED_KEY],
        |row| row.get(0),
    )?;

    if city_count == 0 && seeded_flag == 0 {
        let now = now_rfc3339();
        tx.execute(
            "INSERT INTO cities (
                name, local_name, country, country_code, admin1,
                latitude, longitude, timezone, is_default, sort_order,
                is_auto_located, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, 0, 0, ?9, ?10)",
            params![
                "北京",
                Some("北京"),
                "中国",
                "CN",
                "Beijing",
                39.9042_f64,
                116.4074_f64,
                "Asia/Shanghai",
                &now,
                &now,
            ],
        )?;
        tx.execute(
            "INSERT INTO user_settings (key, value, updated_at)
             VALUES (?1, '1', ?2)
             ON CONFLICT(key) DO UPDATE SET
                 value = excluded.value,
                 updated_at = excluded.updated_at",
            params![CITIES_SEEDED_KEY, &now],
        )?;
        info!("Seeded default city: 北京 (CN)");
    } else if city_count > 0 && seeded_flag == 0 {
        let now = now_rfc3339();
        tx.execute(
            "INSERT OR IGNORE INTO user_settings (key, value, updated_at)
             VALUES (?1, '1', ?2)",
            params![CITIES_SEEDED_KEY, &now],
        )?;
    }

    tx.commit()?;
    Ok(())
}

fn row_to_city(row: &Row<'_>) -> rusqlite::Result<City> {
    Ok(City {
        id: row.get(0)?,
        name: row.get(1)?,
        local_name: row.get(2)?,
        country: row.get(3)?,
        country_code: row.get(4)?,
        admin1: row.get(5)?,
        latitude: row.get(6)?,
        longitude: row.get(7)?,
        timezone: row.get(8)?,
        is_default: row.get::<_, i64>(9)? != 0,
        sort_order: row.get(10)?,
        is_auto_located: row.get::<_, i64>(11)? != 0,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

fn query_cities(conn: &Connection) -> AppResult<Vec<City>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, local_name, country, country_code, admin1,
                latitude, longitude, timezone, is_default, sort_order,
                is_auto_located, created_at, updated_at
         FROM cities
         ORDER BY sort_order ASC, id ASC",
    )?;
    let rows = stmt.query_map([], row_to_city)?;
    let mut cities = Vec::new();
    for city in rows {
        cities.push(city?);
    }
    Ok(cities)
}

fn query_city_by_id(conn: &Connection, city_id: i64) -> AppResult<Option<City>> {
    let city = conn
        .query_row(
            "SELECT id, name, local_name, country, country_code, admin1,
                    latitude, longitude, timezone, is_default, sort_order,
                    is_auto_located, created_at, updated_at
             FROM cities
             WHERE id = ?1",
            params![city_id],
            row_to_city,
        )
        .optional()?;
    Ok(city)
}

fn row_to_weather_alert(row: &Row<'_>) -> rusqlite::Result<WeatherAlert> {
    Ok(WeatherAlert {
        id: row.get(0)?,
        alert_uid: row.get(1)?,
        city_id: row.get(2)?,
        provider: row.get(3)?,
        severity: row.get(4)?,
        urgency: row.get(5)?,
        certainty: row.get(6)?,
        event: row.get(7)?,
        headline: row.get(8)?,
        description: row.get(9)?,
        instruction: row.get(10)?,
        area_desc: row.get(11)?,
        effective_at: row.get(12)?,
        onset_at: row.get(13)?,
        expires_at: row.get(14)?,
        ends_at: row.get(15)?,
        source_url: row.get(16)?,
        status: row.get(17)?,
        notified_at: row.get(18)?,
        fetched_at: row.get(19)?,
    })
}

fn query_alerts_for_city(
    conn: &Connection,
    city_id: i64,
) -> AppResult<(Vec<WeatherAlert>, Vec<WeatherAlert>)> {
    let mut active_stmt = conn.prepare(
        "SELECT id, alert_uid, city_id, provider, severity, urgency, certainty,
                event, headline, description, instruction, area_desc,
                effective_at, onset_at, expires_at, ends_at, source_url,
                status, notified_at, fetched_at
         FROM weather_alerts
         WHERE city_id = ?1 AND status = 'active'
         ORDER BY
             CASE severity
                 WHEN 'Extreme' THEN 1
                 WHEN 'Severe' THEN 2
                 WHEN 'Moderate' THEN 3
                 WHEN 'Minor' THEN 4
                 ELSE 5
             END ASC,
             COALESCE(onset_at, effective_at, fetched_at) DESC,
             id DESC",
    )?;
    let active_rows = active_stmt.query_map(params![city_id], row_to_weather_alert)?;
    let mut active_alerts = Vec::new();
    for item in active_rows {
        active_alerts.push(item?);
    }

    let mut resolved_stmt = conn.prepare(
        "SELECT id, alert_uid, city_id, provider, severity, urgency, certainty,
                event, headline, description, instruction, area_desc,
                effective_at, onset_at, expires_at, ends_at, source_url,
                status, notified_at, fetched_at
         FROM weather_alerts
         WHERE city_id = ?1 AND status != 'active'
         ORDER BY fetched_at DESC, id DESC",
    )?;
    let resolved_rows = resolved_stmt.query_map(params![city_id], row_to_weather_alert)?;
    let mut resolved_alerts = Vec::new();
    for item in resolved_rows {
        resolved_alerts.push(item?);
    }

    Ok((active_alerts, resolved_alerts))
}

fn parse_bool(value: &str) -> Option<bool> {
    match value.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => Some(true),
        "false" | "0" | "no" => Some(false),
        _ => None,
    }
}

fn parse_opt_i32(value: &str) -> Option<i32> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("null") {
        None
    } else {
        trimmed.parse::<i32>().ok()
    }
}

fn parse_opt_u32(value: &str) -> Option<u32> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("null") {
        None
    } else {
        trimmed.parse::<u32>().ok()
    }
}

fn read_settings(conn: &Connection) -> AppResult<UserSettings> {
    let mut settings = UserSettings::default();
    let mut stmt = conn.prepare("SELECT key, value FROM user_settings")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;

    for row in rows {
        let (key, value) = row?;
        match key.as_str() {
            "language" => {
                if !value.trim().is_empty() {
                    settings.language = value;
                }
            }
            "temperature_unit" => {
                if !value.trim().is_empty() {
                    settings.temperature_unit = value;
                }
            }
            "wind_speed_unit" => {
                if !value.trim().is_empty() {
                    settings.wind_speed_unit = value;
                }
            }
            "auto_location_enabled" => {
                if let Some(v) = parse_bool(&value) {
                    settings.auto_location_enabled = v;
                }
            }
            "auto_refresh_minutes" => {
                if let Ok(v) = value.trim().parse::<u32>() {
                    settings.auto_refresh_minutes = v;
                }
            }
            "widget_size" => {
                if !value.trim().is_empty() {
                    settings.widget_size = value;
                }
            }
            "widget_opacity" => {
                if let Ok(v) = value.trim().parse::<f64>() {
                    if v.is_finite() {
                        settings.widget_opacity = v;
                    }
                }
            }
            "always_on_top" => {
                if let Some(v) = parse_bool(&value) {
                    settings.always_on_top = v;
                }
            }
            "position_locked" => {
                if let Some(v) = parse_bool(&value) {
                    settings.position_locked = v;
                }
            }
            "launch_at_startup" => {
                if let Some(v) = parse_bool(&value) {
                    settings.launch_at_startup = v;
                }
            }
            "animations_enabled" => {
                if let Some(v) = parse_bool(&value) {
                    settings.animations_enabled = v;
                }
            }
            "reduce_motion" => {
                if let Some(v) = parse_bool(&value) {
                    settings.reduce_motion = v;
                }
            }
            "low_power_mode" => {
                if let Some(v) = parse_bool(&value) {
                    settings.low_power_mode = v;
                }
            }
            "notifications_enabled" => {
                if let Some(v) = parse_bool(&value) {
                    settings.notifications_enabled = v;
                }
            }
            "alert_min_severity" => {
                if !value.trim().is_empty() {
                    settings.alert_min_severity = value;
                }
            }
            "ai_base_url" => {
                if !value.trim().is_empty() {
                    settings.ai_base_url = value;
                }
            }
            "ai_model" => {
                if !value.trim().is_empty() {
                    settings.ai_model = value;
                }
            }
            "ai_temperature" => {
                if let Ok(v) = value.trim().parse::<f32>() {
                    if v.is_finite() {
                        settings.ai_temperature = v;
                    }
                }
            }
            "window_mode" => {
                if !value.trim().is_empty() {
                    settings.window_mode = value;
                }
            }
            "window_x" => settings.window_x = parse_opt_i32(&value),
            "window_y" => settings.window_y = parse_opt_i32(&value),
            "window_width" => settings.window_width = parse_opt_u32(&value),
            "window_height" => settings.window_height = parse_opt_u32(&value),
            _ => {}
        }
    }

    Ok(settings)
}

fn query_database_info(
    conn: &Connection,
    db_path: &Path,
    is_portable: bool,
) -> AppResult<DatabaseInfo> {
    let city_count: i64 = conn.query_row("SELECT COUNT(1) FROM cities", [], |r| r.get(0))?;
    let weather_cache_count: i64 =
        conn.query_row("SELECT COUNT(1) FROM weather_cache", [], |r| r.get(0))?;
    let radar_cache_count: i64 =
        conn.query_row("SELECT COUNT(1) FROM radar_cache", [], |r| r.get(0))?;
    let history_count: i64 =
        conn.query_row("SELECT COUNT(1) FROM weather_history", [], |r| r.get(0))?;
    let record_count: i64 =
        conn.query_row("SELECT COUNT(1) FROM weather_records", [], |r| r.get(0))?;
    let alert_count: i64 =
        conn.query_row("SELECT COUNT(1) FROM weather_alerts", [], |r| r.get(0))?;
    let schema_version: i32 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;
    let size_bytes = fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);

    Ok(DatabaseInfo {
        db_path: db_path.to_string_lossy().to_string(),
        is_portable,
        size_bytes,
        city_count,
        cache_count: weather_cache_count + radar_cache_count,
        history_count,
        record_count,
        alert_count,
        schema_version,
    })
}

fn paths_refer_to_same_file(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

impl Database {
    pub fn open_default() -> AppResult<Self> {
        let (path, is_portable) = resolve_db_path()?;
        Self::open_at(path, is_portable)
    }

    pub fn open_at(path: PathBuf, is_portable: bool) -> AppResult<Self> {
        ensure_parent_dir(&path)?;
        let mut conn = Connection::open(&path)?;
        configure_pragmas(&conn)?;
        run_migrations(&mut conn)?;
        seed_default_city_if_needed(&mut conn)?;

        let db = Self {
            conn: Mutex::new(conn),
            db_path: path.clone(),
            is_portable,
        };
        db.seed_v2_defaults()?;

        debug!(
            db_path = %path.display(),
            is_portable,
            "Opened SQLite weather database"
        );

        Ok(db)
    }

    pub(crate) fn lock_conn(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::Io(std::io::Error::other("数据库连接锁已损坏")))
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn is_portable(&self) -> bool {
        self.is_portable
    }

    pub fn get_settings(&self) -> AppResult<UserSettings> {
        let conn = self.lock_conn()?;
        read_settings(&conn)
    }

    pub fn save_settings(&self, settings: &UserSettings) -> AppResult<UserSettings> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        let entries: [(&str, String); 19] = [
            ("language", settings.language.clone()),
            ("temperature_unit", settings.temperature_unit.clone()),
            ("wind_speed_unit", settings.wind_speed_unit.clone()),
            (
                "auto_location_enabled",
                settings.auto_location_enabled.to_string(),
            ),
            (
                "auto_refresh_minutes",
                settings.auto_refresh_minutes.to_string(),
            ),
            ("widget_size", settings.widget_size.clone()),
            ("widget_opacity", settings.widget_opacity.to_string()),
            ("always_on_top", settings.always_on_top.to_string()),
            ("position_locked", settings.position_locked.to_string()),
            ("launch_at_startup", settings.launch_at_startup.to_string()),
            (
                "animations_enabled",
                settings.animations_enabled.to_string(),
            ),
            ("reduce_motion", settings.reduce_motion.to_string()),
            ("low_power_mode", settings.low_power_mode.to_string()),
            (
                "notifications_enabled",
                settings.notifications_enabled.to_string(),
            ),
            ("alert_min_severity", settings.alert_min_severity.clone()),
            ("ai_base_url", settings.ai_base_url.clone()),
            ("ai_model", settings.ai_model.clone()),
            ("ai_temperature", settings.ai_temperature.to_string()),
            ("window_mode", settings.window_mode.clone()),
        ];

        {
            let mut upsert_stmt = tx.prepare(
                "INSERT INTO user_settings (key, value, updated_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET
                     value = excluded.value,
                     updated_at = excluded.updated_at",
            )?;
            let mut delete_stmt = tx.prepare("DELETE FROM user_settings WHERE key = ?1")?;

            for (key, value) in entries {
                upsert_stmt.execute(params![key, value, &now])?;
            }

            let optional_entries: [(&str, Option<String>); 4] = [
                ("window_x", settings.window_x.map(|v| v.to_string())),
                ("window_y", settings.window_y.map(|v| v.to_string())),
                ("window_width", settings.window_width.map(|v| v.to_string())),
                (
                    "window_height",
                    settings.window_height.map(|v| v.to_string()),
                ),
            ];

            for (key, opt_value) in optional_entries {
                match opt_value {
                    Some(v) => {
                        upsert_stmt.execute(params![key, v, &now])?;
                    }
                    None => {
                        delete_stmt.execute(params![key])?;
                    }
                }
            }
        }

        let saved = read_settings(&tx)?;
        tx.commit()?;
        Ok(saved)
    }

    pub fn list_cities(&self) -> AppResult<Vec<City>> {
        let conn = self.lock_conn()?;
        query_cities(&conn)
    }

    pub fn get_city(&self, city_id: i64) -> AppResult<Option<City>> {
        let conn = self.lock_conn()?;
        query_city_by_id(&conn, city_id)
    }

    pub fn add_city(&self, input: &NewCityInput) -> AppResult<City> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation("城市名称不能为空".to_string()));
        }
        if !input.latitude.is_finite() || input.latitude < -90.0 || input.latitude > 90.0 {
            return Err(AppError::Validation("城市纬度超出有效范围 (-90..=90)".to_string()));
        }
        if !input.longitude.is_finite() || input.longitude < -180.0 || input.longitude > 180.0 {
            return Err(AppError::Validation(
                "城市经度超出有效范围 (-180..=180)".to_string(),
            ));
        }

        let local_name = input
            .local_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let country = input.country.trim();
        let country_code = input.country_code.trim();
        let admin1 = input.admin1.trim();
        let timezone_trimmed = input.timezone.trim();

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        struct ExistingCityMeta {
            id: i64,
            is_default: bool,
            local_name: Option<String>,
            country: String,
            country_code: String,
            admin1: String,
            timezone: String,
            is_auto_located: bool,
        }

        let existing: Option<ExistingCityMeta> = tx
            .query_row(
                "SELECT id, is_default, local_name, country, country_code, admin1, timezone, is_auto_located
                 FROM cities
                 WHERE ROUND(latitude, 4) = ROUND(?1, 4) AND ROUND(longitude, 4) = ROUND(?2, 4)
                 LIMIT 1",
                params![input.latitude, input.longitude],
                |row| {
                    Ok(ExistingCityMeta {
                        id: row.get(0)?,
                        is_default: row.get::<_, i64>(1)? != 0,
                        local_name: row.get(2)?,
                        country: row.get(3)?,
                        country_code: row.get(4)?,
                        admin1: row.get(5)?,
                        timezone: row.get(6)?,
                        is_auto_located: row.get::<_, i64>(7)? != 0,
                    })
                },
            )
            .optional()?;

        let city_id = if let Some(existing) = existing {
            let has_any_default: i64 =
                tx.query_row("SELECT COUNT(1) FROM cities WHERE is_default = 1", [], |r| {
                    r.get(0)
                })?;

            let make_default = match input.is_default {
                Some(true) => {
                    tx.execute(
                        "UPDATE cities SET is_default = 0 WHERE id != ?1 AND is_default = 1",
                        params![existing.id],
                    )?;
                    true
                }
                _ => existing.is_default || has_any_default == 0,
            };

            let next_local_name = local_name.or(existing.local_name);
            let next_country = if country.is_empty() {
                existing.country
            } else {
                country.to_string()
            };
            let next_country_code = if country_code.is_empty() {
                existing.country_code
            } else {
                country_code.to_string()
            };
            let next_admin1 = if admin1.is_empty() {
                existing.admin1
            } else {
                admin1.to_string()
            };
            let next_timezone = if timezone_trimmed.is_empty() {
                existing.timezone
            } else {
                timezone_trimmed.to_string()
            };
            let next_auto_located = input.is_auto_located.unwrap_or(existing.is_auto_located);

            tx.execute(
                "UPDATE cities
                 SET name = ?1,
                     local_name = ?2,
                     country = ?3,
                     country_code = ?4,
                     admin1 = ?5,
                     timezone = ?6,
                     is_default = ?7,
                     is_auto_located = ?8,
                     updated_at = ?9
                 WHERE id = ?10",
                params![
                    name,
                    next_local_name,
                    next_country,
                    next_country_code,
                    next_admin1,
                    next_timezone,
                    if make_default { 1_i64 } else { 0_i64 },
                    if next_auto_located { 1_i64 } else { 0_i64 },
                    &now,
                    existing.id,
                ],
            )?;
            existing.id
        } else {
            let total_count: i64 =
                tx.query_row("SELECT COUNT(1) FROM cities", [], |r| r.get(0))?;
            let has_any_default: i64 =
                tx.query_row("SELECT COUNT(1) FROM cities WHERE is_default = 1", [], |r| {
                    r.get(0)
                })?;
            let make_default =
                input.is_default == Some(true) || total_count == 0 || has_any_default == 0;

            if make_default {
                tx.execute("UPDATE cities SET is_default = 0 WHERE is_default = 1", [])?;
            }

            let next_sort_order: i32 = tx.query_row(
                "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM cities",
                [],
                |r| r.get(0),
            )?;
            let timezone = if timezone_trimmed.is_empty() {
                "auto"
            } else {
                timezone_trimmed
            };

            tx.execute(
                "INSERT INTO cities (
                    name, local_name, country, country_code, admin1,
                    latitude, longitude, timezone, is_default, sort_order,
                    is_auto_located, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    name,
                    local_name,
                    country,
                    country_code,
                    admin1,
                    input.latitude,
                    input.longitude,
                    timezone,
                    if make_default { 1_i64 } else { 0_i64 },
                    next_sort_order,
                    if input.is_auto_located.unwrap_or(false) {
                        1_i64
                    } else {
                        0_i64
                    },
                    &now,
                    &now,
                ],
            )?;

            tx.execute(
                "INSERT OR IGNORE INTO user_settings (key, value, updated_at)
                 VALUES (?1, '1', ?2)",
                params![CITIES_SEEDED_KEY, &now],
            )?;

            tx.last_insert_rowid()
        };

        let city = query_city_by_id(&tx, city_id)?
            .ok_or_else(|| AppError::NotFound(format!("新增城市后未找到记录 ID: {}", city_id)))?;
        tx.commit()?;
        Ok(city)
    }

    pub fn delete_city(&self, city_id: i64) -> AppResult<()> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;

        let was_default: Option<i64> = tx
            .query_row(
                "SELECT is_default FROM cities WHERE id = ?1",
                params![city_id],
                |row| row.get(0),
            )
            .optional()?;

        let was_default = match was_default {
            Some(flag) => flag != 0,
            None => {
                return Err(AppError::NotFound(format!("未找到城市 ID: {}", city_id)));
            }
        };

        tx.execute("DELETE FROM cities WHERE id = ?1", params![city_id])?;

        if was_default {
            let next_default_id: Option<i64> = tx
                .query_row(
                    "SELECT id FROM cities ORDER BY sort_order ASC, id ASC LIMIT 1",
                    [],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(next_id) = next_default_id {
                tx.execute(
                    "UPDATE cities SET is_default = 1, updated_at = ?1 WHERE id = ?2",
                    params![now_rfc3339(), next_id],
                )?;
            }
        }

        tx.commit()?;
        Ok(())
    }

    pub fn set_default_city(&self, city_id: i64) -> AppResult<Vec<City>> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;

        let exists: i64 = tx.query_row(
            "SELECT COUNT(1) FROM cities WHERE id = ?1",
            params![city_id],
            |row| row.get(0),
        )?;
        if exists == 0 {
            return Err(AppError::NotFound(format!("未找到城市 ID: {}", city_id)));
        }

        let now = now_rfc3339();
        tx.execute("UPDATE cities SET is_default = 0 WHERE is_default = 1", [])?;
        tx.execute(
            "UPDATE cities SET is_default = 1, updated_at = ?1 WHERE id = ?2",
            params![&now, city_id],
        )?;

        let cities = query_cities(&tx)?;
        tx.commit()?;
        Ok(cities)
    }

    pub fn reorder_cities(&self, city_ids: &[i64]) -> AppResult<Vec<City>> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        let existing_ids: Vec<i64> = {
            let mut stmt =
                tx.prepare("SELECT id FROM cities ORDER BY sort_order ASC, id ASC")?;
            let rows = stmt.query_map([], |row| row.get::<_, i64>(0))?;
            let mut ids = Vec::new();
            for id in rows {
                ids.push(id?);
            }
            ids
        };
        let existing_set: HashSet<i64> = existing_ids.iter().copied().collect();

        let mut ordered: Vec<i64> = Vec::with_capacity(existing_ids.len());
        let mut seen: HashSet<i64> = HashSet::new();

        for &cid in city_ids {
            if existing_set.contains(&cid) && seen.insert(cid) {
                ordered.push(cid);
            }
        }
        for cid in existing_ids {
            if seen.insert(cid) {
                ordered.push(cid);
            }
        }

        {
            let mut stmt =
                tx.prepare("UPDATE cities SET sort_order = ?1, updated_at = ?2 WHERE id = ?3")?;
            for (idx, cid) in ordered.into_iter().enumerate() {
                stmt.execute(params![idx as i32, &now, cid])?;
            }
        }

        let cities = query_cities(&tx)?;
        tx.commit()?;
        Ok(cities)
    }

    pub fn get_weather_cache(
        &self,
        city_id: i64,
        cache_type: &str,
    ) -> AppResult<Option<(String, String, String, String)>> {
        let conn = self.lock_conn()?;
        let entry = conn
            .query_row(
                "SELECT payload_json, data_source, fetched_at, expires_at
                 FROM weather_cache
                 WHERE city_id = ?1 AND cache_type = ?2",
                params![city_id, cache_type],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;
        Ok(entry)
    }

    pub fn upsert_weather_cache(
        &self,
        city_id: i64,
        cache_type: &str,
        payload_json: &str,
        data_source: &str,
        ttl_seconds: i64,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now();
        let fetched_at = format_utc(now);
        let expires_at = format_utc(now + Duration::seconds(ttl_seconds.max(0)));

        conn.execute(
            "INSERT INTO weather_cache (
                city_id, cache_type, payload_json, data_source, fetched_at, expires_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(city_id, cache_type) DO UPDATE SET
                payload_json = excluded.payload_json,
                data_source = excluded.data_source,
                fetched_at = excluded.fetched_at,
                expires_at = excluded.expires_at",
            params![
                city_id,
                cache_type,
                payload_json,
                data_source,
                &fetched_at,
                &expires_at,
            ],
        )?;
        Ok(())
    }

    pub fn clear_weather_cache(&self) -> AppResult<usize> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let weather_deleted = tx.execute("DELETE FROM weather_cache", [])?;
        let radar_deleted = tx.execute("DELETE FROM radar_cache", [])?;
        tx.commit()?;
        Ok(weather_deleted + radar_deleted)
    }

    pub fn insert_weather_record_throttled(
        &self,
        city_id: i64,
        current: &CurrentWeather,
        min_interval_secs: i64,
    ) -> AppResult<bool> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = Utc::now();

        if min_interval_secs > 0 {
            let last_recorded_at: Option<String> = tx
                .query_row(
                    "SELECT recorded_at
                     FROM weather_records
                     WHERE city_id = ?1
                     ORDER BY recorded_at DESC
                     LIMIT 1",
                    params![city_id],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(last_str) = last_recorded_at {
                if let Ok(last_dt) = DateTime::parse_from_rfc3339(&last_str) {
                    let elapsed = now.signed_duration_since(last_dt.with_timezone(&Utc));
                    if elapsed < Duration::seconds(min_interval_secs) {
                        return Ok(false);
                    }
                }
            }
        }

        let recorded_at = format_utc(now);
        let raw_json = serde_json::to_string(current).ok();

        tx.execute(
            "INSERT INTO weather_records (
                city_id, recorded_at, temperature, apparent_temperature,
                humidity, precipitation, wind_speed, pressure,
                weather_code, data_source, raw_json
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'local_runtime_cache', ?10)",
            params![
                city_id,
                &recorded_at,
                current.temperature_2m,
                Some(current.apparent_temperature),
                Some(current.relative_humidity_2m),
                Some(current.precipitation),
                Some(current.wind_speed_10m),
                Some(current.pressure_msl),
                Some(current.weather_code),
                raw_json,
            ],
        )?;

        tx.commit()?;
        Ok(true)
    }

    pub fn list_weather_records(
        &self,
        city_id: i64,
        start_date: &str,
        end_date: &str,
    ) -> AppResult<Vec<LocalWeatherRecord>> {
        let conn = self.lock_conn()?;
        let row_mapper = |row: &Row<'_>| -> rusqlite::Result<LocalWeatherRecord> {
            Ok(LocalWeatherRecord {
                id: row.get(0)?,
                city_id: row.get(1)?,
                recorded_at: row.get(2)?,
                temperature: row.get(3)?,
                apparent_temperature: row.get(4)?,
                humidity: row.get(5)?,
                precipitation: row.get(6)?,
                wind_speed: row.get(7)?,
                pressure: row.get(8)?,
                weather_code: row.get(9)?,
                data_source: row.get(10)?,
            })
        };

        let mut records = Vec::new();
        if let Ok(end_naive) = NaiveDate::parse_from_str(end_date.trim(), "%Y-%m-%d") {
            let next_day = (end_naive + Duration::days(1))
                .format("%Y-%m-%d")
                .to_string();
            let mut stmt = conn.prepare(
                "SELECT id, city_id, recorded_at, temperature, apparent_temperature,
                        humidity, precipitation, wind_speed, pressure, weather_code, data_source
                 FROM weather_records
                 WHERE city_id = ?1 AND recorded_at >= ?2 AND recorded_at < ?3
                 ORDER BY recorded_at ASC, id ASC",
            )?;
            let rows = stmt.query_map(params![city_id, start_date.trim(), &next_day], row_mapper)?;
            for item in rows {
                records.push(item?);
            }
        } else {
            let mut stmt = conn.prepare(
                "SELECT id, city_id, recorded_at, temperature, apparent_temperature,
                        humidity, precipitation, wind_speed, pressure, weather_code, data_source
                 FROM weather_records
                 WHERE city_id = ?1 AND recorded_at >= ?2 AND recorded_at <= ?3
                 ORDER BY recorded_at ASC, id ASC",
            )?;
            let rows = stmt.query_map(params![city_id, start_date.trim(), end_date.trim()], row_mapper)?;
            for item in rows {
                records.push(item?);
            }
        }

        Ok(records)
    }

    pub fn upsert_weather_history(
        &self,
        city_id: i64,
        days: &[HistoricalWeatherDay],
    ) -> AppResult<()> {
        if days.is_empty() {
            return Ok(());
        }

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        {
            let mut stmt = tx.prepare(
                "INSERT INTO weather_history (
                    city_id, date, temp_max, temp_min, temp_mean,
                    precipitation_sum, rain_sum, snowfall_sum, wind_speed_max,
                    weather_code, sunrise, sunset, data_source, fetched_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                ON CONFLICT(city_id, date, data_source) DO UPDATE SET
                    temp_max = excluded.temp_max,
                    temp_min = excluded.temp_min,
                    temp_mean = excluded.temp_mean,
                    precipitation_sum = excluded.precipitation_sum,
                    rain_sum = excluded.rain_sum,
                    snowfall_sum = excluded.snowfall_sum,
                    wind_speed_max = excluded.wind_speed_max,
                    weather_code = excluded.weather_code,
                    sunrise = excluded.sunrise,
                    sunset = excluded.sunset,
                    fetched_at = excluded.fetched_at",
            )?;

            for day in days {
                let source = if day.data_source.trim().is_empty() {
                    "open_meteo_historical_reanalysis"
                } else {
                    day.data_source.trim()
                };
                stmt.execute(params![
                    city_id,
                    day.date.trim(),
                    day.temp_max,
                    day.temp_min,
                    day.temp_mean,
                    day.precipitation_sum,
                    day.rain_sum,
                    day.snowfall_sum,
                    day.wind_speed_max,
                    day.weather_code,
                    day.sunrise,
                    day.sunset,
                    source,
                    &now,
                ])?;
            }
        }

        tx.commit()?;
        Ok(())
    }

    pub fn list_weather_history(
        &self,
        city_id: i64,
        start_date: &str,
        end_date: &str,
    ) -> AppResult<Vec<HistoricalWeatherDay>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT date, temp_max, temp_min, temp_mean,
                    precipitation_sum, rain_sum, snowfall_sum, wind_speed_max,
                    weather_code, sunrise, sunset, data_source
             FROM weather_history
             WHERE city_id = ?1 AND date >= ?2 AND date <= ?3
             ORDER BY date ASC",
        )?;

        let rows = stmt.query_map(
            params![city_id, start_date.trim(), end_date.trim()],
            |row| {
                Ok(HistoricalWeatherDay {
                    date: row.get(0)?,
                    temp_max: row.get(1)?,
                    temp_min: row.get(2)?,
                    temp_mean: row.get(3)?,
                    precipitation_sum: row.get(4)?,
                    rain_sum: row.get(5)?,
                    snowfall_sum: row.get(6)?,
                    wind_speed_max: row.get(7)?,
                    weather_code: row.get(8)?,
                    sunrise: row.get(9)?,
                    sunset: row.get(10)?,
                    data_source: row.get(11)?,
                })
            },
        )?;

        let mut days = Vec::new();
        for item in rows {
            days.push(item?);
        }
        Ok(days)
    }

    pub fn sync_weather_alerts(
        &self,
        city_id: i64,
        provider: &str,
        incoming: &[WeatherAlert],
    ) -> AppResult<(Vec<WeatherAlert>, Vec<WeatherAlert>, Vec<WeatherAlert>)> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        let incoming_uids: HashSet<&str> = incoming
            .iter()
            .map(|a| a.alert_uid.as_str())
            .filter(|uid| !uid.trim().is_empty())
            .collect();

        {
            let mut upsert_stmt = tx.prepare(
                "INSERT INTO weather_alerts (
                    alert_uid, city_id, provider, severity, urgency, certainty,
                    event, headline, description, instruction, area_desc,
                    effective_at, onset_at, expires_at, ends_at, source_url,
                    status, notified_at, fetched_at
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11,
                    ?12, ?13, ?14, ?15, ?16,
                    ?17, ?18, ?19
                )
                ON CONFLICT(alert_uid) DO UPDATE SET
                    city_id = excluded.city_id,
                    provider = excluded.provider,
                    severity = excluded.severity,
                    urgency = excluded.urgency,
                    certainty = excluded.certainty,
                    event = excluded.event,
                    headline = excluded.headline,
                    description = excluded.description,
                    instruction = excluded.instruction,
                    area_desc = excluded.area_desc,
                    effective_at = excluded.effective_at,
                    onset_at = excluded.onset_at,
                    expires_at = excluded.expires_at,
                    ends_at = excluded.ends_at,
                    source_url = excluded.source_url,
                    status = excluded.status,
                    notified_at = COALESCE(weather_alerts.notified_at, excluded.notified_at),
                    fetched_at = excluded.fetched_at",
            )?;

            for alert in incoming {
                if alert.alert_uid.trim().is_empty() {
                    continue;
                }
                let effective_provider = if provider.trim().is_empty() {
                    alert.provider.as_str()
                } else {
                    provider
                };
                let effective_severity = if alert.severity.trim().is_empty() {
                    "Unknown"
                } else {
                    alert.severity.as_str()
                };
                let effective_urgency = if alert.urgency.trim().is_empty() {
                    "Unknown"
                } else {
                    alert.urgency.as_str()
                };
                let effective_certainty = if alert.certainty.trim().is_empty() {
                    "Unknown"
                } else {
                    alert.certainty.as_str()
                };
                let effective_status = if alert.status.trim().is_empty() {
                    "active"
                } else {
                    alert.status.as_str()
                };
                let effective_fetched_at = if alert.fetched_at.trim().is_empty() {
                    now.as_str()
                } else {
                    alert.fetched_at.as_str()
                };

                upsert_stmt.execute(params![
                    &alert.alert_uid,
                    city_id,
                    effective_provider,
                    effective_severity,
                    effective_urgency,
                    effective_certainty,
                    &alert.event,
                    &alert.headline,
                    &alert.description,
                    &alert.instruction,
                    &alert.area_desc,
                    &alert.effective_at,
                    &alert.onset_at,
                    &alert.expires_at,
                    &alert.ends_at,
                    &alert.source_url,
                    effective_status,
                    &alert.notified_at,
                    effective_fetched_at,
                ])?;
            }
        }

        let existing_active_uids: Vec<String> = {
            let mut stmt = tx.prepare(
                "SELECT alert_uid
                 FROM weather_alerts
                 WHERE city_id = ?1 AND provider = ?2 AND status = 'active'",
            )?;
            let rows = stmt.query_map(params![city_id, provider], |row| row.get::<_, String>(0))?;
            let mut uids = Vec::new();
            for uid in rows {
                uids.push(uid?);
            }
            uids
        };

        {
            let mut resolve_stmt = tx.prepare(
                "UPDATE weather_alerts
                 SET status = 'resolved', fetched_at = ?1
                 WHERE alert_uid = ?2",
            )?;
            for uid in existing_active_uids {
                if !incoming_uids.contains(uid.as_str()) {
                    resolve_stmt.execute(params![&now, &uid])?;
                }
            }
        }

        let (active_alerts, resolved_alerts) = query_alerts_for_city(&tx, city_id)?;
        let unnotified_active_alerts: Vec<WeatherAlert> = active_alerts
            .iter()
            .filter(|a| a.notified_at.is_none())
            .cloned()
            .collect();

        tx.commit()?;
        Ok((active_alerts, resolved_alerts, unnotified_active_alerts))
    }

    pub fn mark_alerts_notified(&self, alert_uids: &[String]) -> AppResult<()> {
        if alert_uids.is_empty() {
            return Ok(());
        }

        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        let now = now_rfc3339();

        {
            let mut stmt = tx.prepare(
                "UPDATE weather_alerts
                 SET notified_at = COALESCE(notified_at, ?1)
                 WHERE alert_uid = ?2",
            )?;
            for uid in alert_uids {
                stmt.execute(params![&now, uid])?;
            }
        }

        tx.commit()?;
        Ok(())
    }

    pub fn list_weather_alerts(
        &self,
        city_id: i64,
    ) -> AppResult<(Vec<WeatherAlert>, Vec<WeatherAlert>)> {
        let conn = self.lock_conn()?;
        query_alerts_for_city(&conn, city_id)
    }

    #[allow(clippy::type_complexity)]
    pub fn get_radar_cache(
        &self,
        provider: &str,
    ) -> AppResult<Option<(String, i64, String, String, String)>> {
        let conn = self.lock_conn()?;
        let entry = conn
            .query_row(
                "SELECT host, generated_at, frames_json, fetched_at, expires_at
                 FROM radar_cache
                 WHERE provider = ?1",
                params![provider],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            )
            .optional()?;
        Ok(entry)
    }

    pub fn upsert_radar_cache(
        &self,
        provider: &str,
        host: &str,
        generated_at: i64,
        frames_json: &str,
        ttl_seconds: i64,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now();
        let fetched_at = format_utc(now);
        let expires_at = format_utc(now + Duration::seconds(ttl_seconds.max(0)));

        conn.execute(
            "INSERT INTO radar_cache (
                provider, host, generated_at, frames_json, fetched_at, expires_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(provider) DO UPDATE SET
                host = excluded.host,
                generated_at = excluded.generated_at,
                frames_json = excluded.frames_json,
                fetched_at = excluded.fetched_at,
                expires_at = excluded.expires_at",
            params![
                provider,
                host,
                generated_at,
                frames_json,
                &fetched_at,
                &expires_at,
            ],
        )?;
        Ok(())
    }

    pub fn create_ai_conversation(
        &self,
        title: &str,
        city_id: Option<i64>,
    ) -> AppResult<AiConversation> {
        let conn = self.lock_conn()?;
        let trimmed = title.trim();
        let effective_title = if trimmed.is_empty() {
            "天气助手对话"
        } else {
            trimmed
        };
        let now = now_rfc3339();

        conn.execute(
            "INSERT INTO ai_conversations (title, city_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![effective_title, city_id, &now, &now],
        )?;
        let id = conn.last_insert_rowid();

        Ok(AiConversation {
            id,
            title: effective_title.to_string(),
            city_id,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn list_ai_conversations(&self) -> AppResult<Vec<AiConversation>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, title, city_id, created_at, updated_at
             FROM ai_conversations
             ORDER BY updated_at DESC, id DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(AiConversation {
                id: row.get(0)?,
                title: row.get(1)?,
                city_id: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })?;
        let mut conversations = Vec::new();
        for item in rows {
            conversations.push(item?);
        }
        Ok(conversations)
    }

    pub fn delete_ai_conversation(&self, conversation_id: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let affected = conn.execute(
            "DELETE FROM ai_conversations WHERE id = ?1",
            params![conversation_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "未找到 AI 对话 ID: {}",
                conversation_id
            )));
        }
        Ok(())
    }

    pub fn add_ai_message(
        &self,
        conversation_id: i64,
        role: &str,
        content: &str,
        mode: &str,
        weather_context_json: Option<&str>,
    ) -> AppResult<AiMessage> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;

        let exists: i64 = tx.query_row(
            "SELECT COUNT(1) FROM ai_conversations WHERE id = ?1",
            params![conversation_id],
            |row| row.get(0),
        )?;
        if exists == 0 {
            return Err(AppError::NotFound(format!(
                "未找到 AI 对话 ID: {}",
                conversation_id
            )));
        }

        let now = now_rfc3339();
        let effective_mode = if mode.trim().is_empty() {
            "local_rule_engine"
        } else {
            mode.trim()
        };

        tx.execute(
            "INSERT INTO ai_messages (
                conversation_id, role, content, mode, weather_context_json, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                conversation_id,
                role,
                content,
                effective_mode,
                weather_context_json,
                &now,
            ],
        )?;
        let id = tx.last_insert_rowid();

        tx.execute(
            "UPDATE ai_conversations SET updated_at = ?1 WHERE id = ?2",
            params![&now, conversation_id],
        )?;

        tx.commit()?;

        Ok(AiMessage {
            id,
            conversation_id,
            role: role.to_string(),
            content: content.to_string(),
            mode: effective_mode.to_string(),
            weather_context_json: weather_context_json.map(ToOwned::to_owned),
            created_at: now,
        })
    }

    pub fn list_ai_messages(&self, conversation_id: i64) -> AppResult<Vec<AiMessage>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, conversation_id, role, content, mode, weather_context_json, created_at
             FROM ai_messages
             WHERE conversation_id = ?1
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map(params![conversation_id], |row| {
            Ok(AiMessage {
                id: row.get(0)?,
                conversation_id: row.get(1)?,
                role: row.get(2)?,
                content: row.get(3)?,
                mode: row.get(4)?,
                weather_context_json: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;
        let mut messages = Vec::new();
        for item in rows {
            messages.push(item?);
        }
        Ok(messages)
    }

    pub fn get_database_info(&self) -> AppResult<DatabaseInfo> {
        let conn = self.lock_conn()?;
        query_database_info(&conn, &self.db_path, self.is_portable)
    }

    pub fn backup_to(&self, target_path: &Path) -> AppResult<PathBuf> {
        if target_path.as_os_str().is_empty() {
            return Err(AppError::Validation("备份目标路径不能为空".to_string()));
        }
        if paths_refer_to_same_file(target_path, &self.db_path) {
            return Err(AppError::Validation(
                "备份目标路径不能与当前数据库路径相同".to_string(),
            ));
        }

        ensure_parent_dir(target_path)?;

        let conn = self.lock_conn()?;
        let mut dst_conn = Connection::open(target_path)?;
        {
            let backup = Backup::new(&conn, &mut dst_conn)?;
            backup.run_to_completion(100, StdDuration::from_millis(25), None)?;
        }
        if let Err(err) = dst_conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
            warn!(error = %err, "Optional WAL checkpoint on backup file skipped");
        }
        drop(dst_conn);

        info!(target = %target_path.display(), "Completed SQLite online backup");
        Ok(target_path.to_path_buf())
    }

    pub fn restore_from(&self, source_path: &Path) -> AppResult<DatabaseInfo> {
        if !source_path.exists() || !source_path.is_file() {
            return Err(AppError::NotFound(format!(
                "备份文件不存在: {}",
                source_path.display()
            )));
        }
        if paths_refer_to_same_file(source_path, &self.db_path) {
            return Err(AppError::Validation(
                "恢复源文件不能与当前数据库路径相同".to_string(),
            ));
        }

        let src_conn = Connection::open_with_flags(
            source_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| AppError::Validation(format!("无法以只读模式打开备份数据库: {}", e)))?;

        let integrity: String = src_conn
            .query_row("PRAGMA integrity_check;", [], |row| row.get(0))
            .map_err(|e| AppError::Validation(format!("备份文件不是有效的 SQLite 数据库: {}", e)))?;
        if !integrity.eq_ignore_ascii_case("ok") {
            return Err(AppError::Validation(format!(
                "备份文件完整性校验失败: {}",
                integrity
            )));
        }

        for required_table in ["cities", "user_settings"] {
            let exists: i64 = src_conn.query_row(
                "SELECT COUNT(1) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                params![required_table],
                |row| row.get(0),
            )?;
            if exists == 0 {
                return Err(AppError::Validation(format!(
                    "备份文件缺少必需数据表: {}",
                    required_table
                )));
            }
        }

        let mut dst_conn = self.lock_conn()?;
        {
            let backup = Backup::new(&src_conn, &mut dst_conn)?;
            backup.run_to_completion(100, StdDuration::from_millis(25), None)?;
        }
        drop(src_conn);

        configure_pragmas(&dst_conn)?;
        run_migrations(&mut dst_conn)?;
        v2::seed_v2_defaults_on_conn(&mut dst_conn)?;

        let info = query_database_info(&dst_conn, &self.db_path, self.is_portable)?;
        info!(source = %source_path.display(), "Restored SQLite database from backup");
        Ok(info)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn sample_current_weather(temp: f64) -> CurrentWeather {
        CurrentWeather {
            time: now_rfc3339(),
            temperature_2m: temp,
            apparent_temperature: temp - 1.2,
            relative_humidity_2m: 58.0,
            precipitation: 0.0,
            rain: 0.0,
            showers: 0.0,
            snowfall: 0.0,
            weather_code: 1,
            cloud_cover: 20.0,
            pressure_msl: 1015.5,
            wind_speed_10m: 11.4,
            wind_direction_10m: 180.0,
            wind_gusts_10m: 18.0,
            visibility: Some(10000.0),
            uv_index: Some(4.2),
            is_day: true,
        }
    }

    fn sample_alert(uid: &str, city_id: i64, provider: &str, severity: &str, headline: &str) -> WeatherAlert {
        WeatherAlert {
            id: 0,
            alert_uid: uid.to_string(),
            city_id,
            provider: provider.to_string(),
            severity: severity.to_string(),
            urgency: "Immediate".to_string(),
            certainty: "Observed".to_string(),
            event: "Severe Thunderstorm Warning".to_string(),
            headline: headline.to_string(),
            description: "Strong winds and heavy rain expected.".to_string(),
            instruction: Some("Stay indoors.".to_string()),
            area_desc: "Metro Area".to_string(),
            effective_at: Some("2026-07-01T10:00:00Z".to_string()),
            onset_at: Some("2026-07-01T10:00:00Z".to_string()),
            expires_at: Some("2026-07-01T14:00:00Z".to_string()),
            ends_at: Some("2026-07-01T14:00:00Z".to_string()),
            source_url: Some("https://api.weather.gov/alerts/1".to_string()),
            status: "active".to_string(),
            notified_at: None,
            fetched_at: now_rfc3339(),
        }
    }

    #[test]
    fn test_resolve_db_path_modes() {
        let dir = tempdir().unwrap();
        let exe_standard = dir.path().join("weather.exe");
        let exe_portable_name = dir.path().join("Weather-Portable.exe");
        let custom_db = dir.path().join("custom").join("my.db");
        let appdata = dir.path().join("AppDataRoaming");

        // 1. WEATHER_DB_PATH env override
        let (path, portable) = resolve_db_path_from(
            Some(custom_db.to_string_lossy().to_string()),
            &["weather.exe".into(), "--portable".into()],
            Some(&exe_portable_name),
            Some(appdata.to_string_lossy().to_string()),
        )
        .unwrap();
        assert_eq!(path, custom_db);
        assert!(!portable);

        // 2. --portable CLI arg
        let (path, portable) = resolve_db_path_from(
            None,
            &["weather.exe".into(), "--portable".into()],
            Some(&exe_standard),
            Some(appdata.to_string_lossy().to_string()),
        )
        .unwrap();
        assert_eq!(path, dir.path().join("WeatherData").join("weather.db"));
        assert!(portable);

        // 3. Portable filename
        let (path, portable) = resolve_db_path_from(
            None,
            &["Weather-Portable.exe".into()],
            Some(&exe_portable_name),
            Some(appdata.to_string_lossy().to_string()),
        )
        .unwrap();
        assert_eq!(path, dir.path().join("WeatherData").join("weather.db"));
        assert!(portable);

        // 4. portable.flag next to exe
        let flag_dir = tempdir().unwrap();
        fs::write(flag_dir.path().join("portable.flag"), b"").unwrap();
        let flag_exe = flag_dir.path().join("weather.exe");
        let (path, portable) = resolve_db_path_from(
            None,
            &["weather.exe".into()],
            Some(&flag_exe),
            Some(appdata.to_string_lossy().to_string()),
        )
        .unwrap();
        assert_eq!(path, flag_dir.path().join("WeatherData").join("weather.db"));
        assert!(portable);

        // 5. Standard installed mode (%APPDATA%/com.weather.desktop/weather.db)
        let (path, portable) = resolve_db_path_from(
            None,
            &["weather.exe".into()],
            Some(&exe_standard),
            Some(appdata.to_string_lossy().to_string()),
        )
        .unwrap();
        assert_eq!(
            path,
            appdata.join("com.weather.desktop").join("weather.db")
        );
        assert!(!portable);
    }

    #[test]
    fn test_migrations_and_beijing_seeding_no_resurrection() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("weather.db");

        {
            let db = Database::open_at(db_path.clone(), true).unwrap();
            assert_eq!(db.db_path(), db_path.as_path());
            assert!(db.is_portable());

            let info = db.get_database_info().unwrap();
            assert_eq!(info.schema_version, 3);
            assert_eq!(info.city_count, 1);

            let cities = db.list_cities().unwrap();
            assert_eq!(cities.len(), 1);
            let beijing = &cities[0];
            assert_eq!(beijing.name, "北京");
            assert_eq!(beijing.country_code, "CN");
            assert_eq!(beijing.admin1, "Beijing");
            assert_eq!(beijing.timezone, "Asia/Shanghai");
            assert!((beijing.latitude - 39.9042).abs() < 1e-6);
            assert!((beijing.longitude - 116.4074).abs() < 1e-6);
            assert!(beijing.is_default);
            assert_eq!(beijing.sort_order, 0);

            // Delete Beijing intentionally
            db.delete_city(beijing.id).unwrap();
            assert!(db.list_cities().unwrap().is_empty());
        }

        // Re-open database: migrations stay idempotent and Beijing must NOT be resurrected
        let db = Database::open_at(db_path, true).unwrap();
        assert_eq!(db.get_database_info().unwrap().schema_version, 3);
        assert!(db.list_cities().unwrap().is_empty());
    }

    #[test]
    fn test_city_dedup_default_reorder_and_delete_promotion() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("weather.db"), false).unwrap();

        let beijing = db.list_cities().unwrap().remove(0);

        let shanghai = db
            .add_city(&NewCityInput {
                name: "Shanghai".to_string(),
                local_name: Some("上海".to_string()),
                country: "China".to_string(),
                country_code: "CN".to_string(),
                admin1: "Shanghai".to_string(),
                latitude: 31.2304,
                longitude: 121.4737,
                timezone: "Asia/Shanghai".to_string(),
                is_default: Some(false),
                is_auto_located: Some(false),
            })
            .unwrap();
        assert!(!shanghai.is_default);
        assert_eq!(db.list_cities().unwrap().len(), 2);

        // Deduplicate within 4-decimal coordinate precision and promote to default
        let shanghai_dup = db
            .add_city(&NewCityInput {
                name: "上海市".to_string(),
                local_name: Some("上海".to_string()),
                country: "中国".to_string(),
                country_code: "CN".to_string(),
                admin1: "上海".to_string(),
                latitude: 31.23044,
                longitude: 121.47366,
                timezone: "Asia/Shanghai".to_string(),
                is_default: Some(true),
                is_auto_located: None,
            })
            .unwrap();
        assert_eq!(shanghai_dup.id, shanghai.id);
        assert_eq!(shanghai_dup.name, "上海市");
        assert!(shanghai_dup.is_default);
        assert_eq!(db.list_cities().unwrap().len(), 2);
        assert!(!db.get_city(beijing.id).unwrap().unwrap().is_default);

        let tokyo = db
            .add_city(&NewCityInput {
                name: "Tokyo".to_string(),
                local_name: Some("东京".to_string()),
                country: "Japan".to_string(),
                country_code: "JP".to_string(),
                admin1: "Tokyo".to_string(),
                latitude: 35.6762,
                longitude: 139.6503,
                timezone: "Asia/Tokyo".to_string(),
                is_default: Some(false),
                is_auto_located: Some(false),
            })
            .unwrap();

        // Reorder: Tokyo (0), Beijing (1), Shanghai (2)
        let reordered = db
            .reorder_cities(&[tokyo.id, beijing.id, shanghai.id])
            .unwrap();
        let ids: Vec<i64> = reordered.iter().map(|c| c.id).collect();
        assert_eq!(ids, vec![tokyo.id, beijing.id, shanghai.id]);
        assert_eq!(reordered[0].sort_order, 0);
        assert_eq!(reordered[1].sort_order, 1);
        assert_eq!(reordered[2].sort_order, 2);

        // Set Tokyo as default, then delete Tokyo -> Beijing (first remaining) becomes default
        let after_default = db.set_default_city(tokyo.id).unwrap();
        assert!(after_default.iter().find(|c| c.id == tokyo.id).unwrap().is_default);
        assert!(!after_default.iter().find(|c| c.id == shanghai.id).unwrap().is_default);

        db.delete_city(tokyo.id).unwrap();
        let remaining = db.list_cities().unwrap();
        assert_eq!(remaining.len(), 2);
        assert_eq!(remaining[0].id, beijing.id);
        assert!(remaining[0].is_default);
        assert!(!remaining[1].is_default);

        // Validation checks
        assert!(db
            .add_city(&NewCityInput {
                name: "   ".to_string(),
                local_name: None,
                country: "".to_string(),
                country_code: "".to_string(),
                admin1: "".to_string(),
                latitude: 0.0,
                longitude: 0.0,
                timezone: "UTC".to_string(),
                is_default: None,
                is_auto_located: None,
            })
            .is_err());
    }

    #[test]
    fn test_settings_persistence() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("weather.db");

        {
            let db = Database::open_at(db_path.clone(), false).unwrap();
            let defaults = db.get_settings().unwrap();
            assert_eq!(defaults.language, "zh-CN");
            assert_eq!(defaults.temperature_unit, "celsius");
            assert_eq!(defaults.auto_refresh_minutes, 15);
            assert!(defaults.window_x.is_none());

            let updated = UserSettings {
                language: "en-US".to_string(),
                temperature_unit: "fahrenheit".to_string(),
                wind_speed_unit: "mph".to_string(),
                auto_location_enabled: true,
                auto_refresh_minutes: 30,
                widget_size: "large".to_string(),
                widget_opacity: 0.85,
                always_on_top: false,
                position_locked: true,
                launch_at_startup: true,
                animations_enabled: false,
                reduce_motion: true,
                low_power_mode: true,
                notifications_enabled: false,
                alert_min_severity: "Severe".to_string(),
                ai_base_url: "https://example.com/v1".to_string(),
                ai_model: "gpt-4.1-mini".to_string(),
                ai_temperature: 0.7,
                window_mode: "detail".to_string(),
                window_x: Some(120),
                window_y: Some(240),
                window_width: Some(1040),
                window_height: Some(730),
            };
            let saved = db.save_settings(&updated).unwrap();
            assert_eq!(saved.language, "en-US");
            assert_eq!(saved.window_x, Some(120));
            assert_eq!(saved.window_height, Some(730));
        }

        // Reopen and verify persistence
        let db = Database::open_at(db_path, false).unwrap();
        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.language, "en-US");
        assert_eq!(loaded.temperature_unit, "fahrenheit");
        assert_eq!(loaded.wind_speed_unit, "mph");
        assert!(loaded.auto_location_enabled);
        assert_eq!(loaded.auto_refresh_minutes, 30);
        assert_eq!(loaded.widget_size, "large");
        assert!((loaded.widget_opacity - 0.85).abs() < 1e-6);
        assert!(!loaded.always_on_top);
        assert!(loaded.position_locked);
        assert!(loaded.launch_at_startup);
        assert!(!loaded.animations_enabled);
        assert!(loaded.reduce_motion);
        assert!(loaded.low_power_mode);
        assert!(!loaded.notifications_enabled);
        assert_eq!(loaded.alert_min_severity, "Severe");
        assert_eq!(loaded.ai_base_url, "https://example.com/v1");
        assert_eq!(loaded.ai_model, "gpt-4.1-mini");
        assert!((loaded.ai_temperature - 0.7).abs() < 1e-6);
        assert_eq!(loaded.window_mode, "detail");
        assert_eq!(loaded.window_x, Some(120));
        assert_eq!(loaded.window_y, Some(240));
        assert_eq!(loaded.window_width, Some(1040));
        assert_eq!(loaded.window_height, Some(730));

        // Clearing optional bounds back to None
        let mut cleared = loaded;
        cleared.window_x = None;
        cleared.window_y = None;
        let saved = db.save_settings(&cleared).unwrap();
        assert!(saved.window_x.is_none());
        assert!(saved.window_y.is_none());
    }

    #[test]
    fn test_weather_cache_and_radar_cache_upsert_clear() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("weather.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        assert!(db.get_weather_cache(city_id, "forecast").unwrap().is_none());
        db.upsert_weather_cache(city_id, "forecast", "{\"temp\":22}", "open_meteo", 900)
            .unwrap();
        let (payload, source, fetched_at, expires_at) =
            db.get_weather_cache(city_id, "forecast").unwrap().unwrap();
        assert_eq!(payload, "{\"temp\":22}");
        assert_eq!(source, "open_meteo");
        assert!(expires_at > fetched_at);

        // Update existing entry via upsert
        db.upsert_weather_cache(city_id, "forecast", "{\"temp\":24}", "open_meteo", 600)
            .unwrap();
        let (payload2, _, _, _) = db.get_weather_cache(city_id, "forecast").unwrap().unwrap();
        assert_eq!(payload2, "{\"temp\":24}");

        // Radar cache upsert & fetch
        assert!(db.get_radar_cache("rainviewer").unwrap().is_none());
        db.upsert_radar_cache(
            "rainviewer",
            "https://tilecache.rainviewer.com",
            1735000000,
            "[{\"time\":1735000000}]",
            600,
        )
        .unwrap();
        let (host, generated_at, frames_json, r_fetched, r_expires) =
            db.get_radar_cache("rainviewer").unwrap().unwrap();
        assert_eq!(host, "https://tilecache.rainviewer.com");
        assert_eq!(generated_at, 1735000000);
        assert_eq!(frames_json, "[{\"time\":1735000000}]");
        assert!(r_expires > r_fetched);

        assert_eq!(db.get_database_info().unwrap().cache_count, 2);

        let cleared = db.clear_weather_cache().unwrap();
        assert_eq!(cleared, 2);
        assert!(db.get_weather_cache(city_id, "forecast").unwrap().is_none());
        assert!(db.get_radar_cache("rainviewer").unwrap().is_none());
        assert_eq!(db.get_database_info().unwrap().cache_count, 0);
    }

    #[test]
    fn test_history_and_local_records_separation_and_throttling() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("weather.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        // Throttled local weather records
        let inserted1 = db
            .insert_weather_record_throttled(city_id, &sample_current_weather(21.5), 300)
            .unwrap();
        assert!(inserted1);

        let inserted2 = db
            .insert_weather_record_throttled(city_id, &sample_current_weather(22.0), 300)
            .unwrap();
        assert!(!inserted2, "Second insert within 300s must be throttled");

        let inserted3 = db
            .insert_weather_record_throttled(city_id, &sample_current_weather(23.0), 0)
            .unwrap();
        assert!(inserted3);

        let today = Utc::now().format("%Y-%m-%d").to_string();
        let records = db.list_weather_records(city_id, &today, &today).unwrap();
        assert_eq!(records.len(), 2);
        assert!(records
            .iter()
            .all(|r| r.data_source == "local_runtime_cache"));
        assert!((records[0].temperature - 21.5).abs() < 1e-6);
        assert!((records[1].temperature - 23.0).abs() < 1e-6);

        // Historical reanalysis days kept strictly separate from local records
        let days = vec![
            HistoricalWeatherDay {
                date: "2026-01-01".to_string(),
                temp_max: Some(4.5),
                temp_min: Some(-5.2),
                temp_mean: Some(-0.4),
                precipitation_sum: Some(0.0),
                rain_sum: Some(0.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(16.2),
                weather_code: Some(0),
                sunrise: Some("2026-01-01T07:36".to_string()),
                sunset: Some("2026-01-01T16:58".to_string()),
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
            HistoricalWeatherDay {
                date: "2026-01-02".to_string(),
                temp_max: Some(6.0),
                temp_min: Some(-4.0),
                temp_mean: Some(1.0),
                precipitation_sum: Some(1.2),
                rain_sum: Some(1.2),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(12.0),
                weather_code: Some(61),
                sunrise: None,
                sunset: None,
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
        ];
        db.upsert_weather_history(city_id, &days).unwrap();

        // Update 2026-01-01 via upsert
        let mut updated_day = days[0].clone();
        updated_day.temp_max = Some(5.1);
        db.upsert_weather_history(city_id, &[updated_day]).unwrap();

        let history = db
            .list_weather_history(city_id, "2026-01-01", "2026-01-02")
            .unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].date, "2026-01-01");
        assert!((history[0].temp_max.unwrap() - 5.1).abs() < 1e-6);
        assert_eq!(history[0].data_source, "open_meteo_historical_reanalysis");

        // Local records query for historical dates does not return weather_history rows
        let records_in_jan = db
            .list_weather_records(city_id, "2026-01-01", "2026-01-02")
            .unwrap();
        assert!(records_in_jan.is_empty());

        let info = db.get_database_info().unwrap();
        assert_eq!(info.history_count, 2);
        assert_eq!(info.record_count, 2);
    }

    #[test]
    fn test_weather_alerts_dedup_notification_and_resolution() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("weather.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        let a1 = sample_alert("nws-1", city_id, "nws", "Severe", "Headline 1");
        let a2 = sample_alert("nws-2", city_id, "nws", "Moderate", "Headline 2");

        let (active, resolved, unnotified) = db
            .sync_weather_alerts(city_id, "nws", &[a1.clone(), a2.clone()])
            .unwrap();
        assert_eq!(active.len(), 2);
        assert!(resolved.is_empty());
        assert_eq!(unnotified.len(), 2);
        assert_eq!(active[0].alert_uid, "nws-1"); // Severe ranked above Moderate

        // Mark nws-1 notified
        db.mark_alerts_notified(&["nws-1".to_string()]).unwrap();

        // Sync again: nws-1 updated, nws-2 absent (must resolve), nws-3 added (unnotified)
        let a1_updated = sample_alert("nws-1", city_id, "nws", "Severe", "Headline 1 Updated");
        let a3 = sample_alert("nws-3", city_id, "nws", "Extreme", "Headline 3");
        let (active2, resolved2, unnotified2) = db
            .sync_weather_alerts(city_id, "nws", &[a1_updated, a3])
            .unwrap();

        assert_eq!(active2.len(), 2);
        assert_eq!(active2[0].alert_uid, "nws-3"); // Extreme ranked first
        assert_eq!(active2[1].alert_uid, "nws-1");
        assert_eq!(active2[1].headline, "Headline 1 Updated");
        assert!(active2[1].notified_at.is_some());

        assert_eq!(resolved2.len(), 1);
        assert_eq!(resolved2[0].alert_uid, "nws-2");
        assert_eq!(resolved2[0].status, "resolved");

        assert_eq!(unnotified2.len(), 1);
        assert_eq!(unnotified2[0].alert_uid, "nws-3");

        // Syncing a different provider with empty alerts must NOT resolve nws alerts
        let (active3, resolved3, _) = db.sync_weather_alerts(city_id, "other_provider", &[]).unwrap();
        assert_eq!(active3.len(), 2);
        assert_eq!(resolved3.len(), 1);

        let (listed_active, listed_resolved) = db.list_weather_alerts(city_id).unwrap();
        assert_eq!(listed_active.len(), 2);
        assert_eq!(listed_resolved.len(), 1);
    }

    #[test]
    fn test_ai_conversations_and_messages() {
        let dir = tempdir().unwrap();
        let db = Database::open_at(dir.path().join("weather.db"), false).unwrap();
        let city_id = db.list_cities().unwrap()[0].id;

        let conv1 = db.create_ai_conversation("今日穿衣建议", Some(city_id)).unwrap();
        let conv2 = db.create_ai_conversation("周末出行分析", Some(city_id)).unwrap();

        std::thread::sleep(StdDuration::from_millis(5));

        let msg1 = db
            .add_ai_message(conv1.id, "user", "今天穿什么合适？", "local_rule_engine", None)
            .unwrap();
        let msg2 = db
            .add_ai_message(
                conv1.id,
                "assistant",
                "建议穿薄外套。",
                "local_rule_engine",
                Some("{\"temp\":18}"),
            )
            .unwrap();
        assert_eq!(msg1.conversation_id, conv1.id);
        assert_eq!(msg2.weather_context_json.as_deref(), Some("{\"temp\":18}"));

        let messages = db.list_ai_messages(conv1.id).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].role, "user");
        assert_eq!(messages[1].role, "assistant");

        let convs = db.list_ai_conversations().unwrap();
        assert_eq!(convs.len(), 2);
        assert_eq!(convs[0].id, conv1.id);
        assert_eq!(convs[1].id, conv2.id);

        // Cascade delete messages when deleting conversation
        db.delete_ai_conversation(conv1.id).unwrap();
        assert_eq!(db.list_ai_conversations().unwrap().len(), 1);
        assert!(db.list_ai_messages(conv1.id).unwrap().is_empty());
    }

    #[test]
    fn test_backup_and_restore_with_validation() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("live.db");
        let backup_path = dir.path().join("backups").join("weather_backup.db");
        let corrupt_path = dir.path().join("corrupt.db");
        let missing_tables_path = dir.path().join("empty_sqlite.db");

        let db = Database::open_at(db_path, false).unwrap();

        // Populate state before backup
        let shanghai = db
            .add_city(&NewCityInput {
                name: "上海".to_string(),
                local_name: Some("上海".to_string()),
                country: "中国".to_string(),
                country_code: "CN".to_string(),
                admin1: "Shanghai".to_string(),
                latitude: 31.2304,
                longitude: 121.4737,
                timezone: "Asia/Shanghai".to_string(),
                is_default: Some(true),
                is_auto_located: Some(false),
            })
            .unwrap();
        let mut settings = db.get_settings().unwrap();
        settings.temperature_unit = "fahrenheit".to_string();
        db.save_settings(&settings).unwrap();
        db.insert_weather_record_throttled(shanghai.id, &sample_current_weather(26.0), 0)
            .unwrap();
        let conv = db.create_ai_conversation("备份测试", Some(shanghai.id)).unwrap();
        db.add_ai_message(conv.id, "user", "测试消息", "local_rule_engine", None)
            .unwrap();

        // Execute online backup
        let saved_backup = db.backup_to(&backup_path).unwrap();
        assert_eq!(saved_backup, backup_path);
        assert!(backup_path.exists());

        // Mutate live DB after backup
        db.delete_city(shanghai.id).unwrap();
        settings.temperature_unit = "celsius".to_string();
        db.save_settings(&settings).unwrap();
        assert_eq!(db.list_cities().unwrap().len(), 1);
        assert_eq!(db.get_settings().unwrap().temperature_unit, "celsius");

        // Reject corrupt file
        fs::write(&corrupt_path, b"not a sqlite file at all").unwrap();
        assert!(db.restore_from(&corrupt_path).is_err());

        // Reject valid SQLite file missing core tables
        {
            let empty_conn = Connection::open(&missing_tables_path).unwrap();
            empty_conn
                .execute("CREATE TABLE other_table (id INTEGER PRIMARY KEY)", [])
                .unwrap();
        }
        assert!(db.restore_from(&missing_tables_path).is_err());
        // Live DB remains untouched after failed restores
        assert_eq!(db.list_cities().unwrap().len(), 1);

        // Restore from valid backup
        let restored_info = db.restore_from(&backup_path).unwrap();
        assert_eq!(restored_info.city_count, 2);
        assert_eq!(restored_info.record_count, 1);
        assert_eq!(restored_info.schema_version, 3);

        let restored_settings = db.get_settings().unwrap();
        assert_eq!(restored_settings.temperature_unit, "fahrenheit");
        let restored_cities = db.list_cities().unwrap();
        assert!(restored_cities.iter().any(|c| c.name == "上海" && c.is_default));
        let restored_convs = db.list_ai_conversations().unwrap();
        assert_eq!(restored_convs.len(), 1);
        assert_eq!(db.list_ai_messages(restored_convs[0].id).unwrap().len(), 1);
    }
}
