-- Weather v1.0.0 Initial SQLite Schema
-- Migration 001: Core tables and indexes

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    local_name TEXT,
    country TEXT NOT NULL DEFAULT '',
    country_code TEXT NOT NULL DEFAULT '',
    admin1 TEXT NOT NULL DEFAULT '',
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'auto',
    is_default INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_auto_located INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cities_coords
    ON cities (ROUND(latitude, 4), ROUND(longitude, 4));
CREATE INDEX IF NOT EXISTS idx_cities_sort
    ON cities (sort_order ASC, id ASC);

CREATE TABLE IF NOT EXISTS user_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weather_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    cache_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    data_source TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_weather_cache_city_type
    ON weather_cache (city_id, cache_type);
CREATE INDEX IF NOT EXISTS idx_weather_cache_expires
    ON weather_cache (expires_at);

CREATE TABLE IF NOT EXISTS weather_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    temp_max REAL,
    temp_min REAL,
    temp_mean REAL,
    precipitation_sum REAL,
    rain_sum REAL,
    snowfall_sum REAL,
    wind_speed_max REAL,
    weather_code INTEGER,
    sunrise TEXT,
    sunset TEXT,
    data_source TEXT NOT NULL DEFAULT 'open_meteo_historical_reanalysis',
    fetched_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_weather_history_unique
    ON weather_history (city_id, date, data_source);
CREATE INDEX IF NOT EXISTS idx_weather_history_city_date
    ON weather_history (city_id, date DESC);

CREATE TABLE IF NOT EXISTS weather_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    recorded_at TEXT NOT NULL,
    temperature REAL NOT NULL,
    apparent_temperature REAL,
    humidity REAL,
    precipitation REAL,
    wind_speed REAL,
    pressure REAL,
    weather_code INTEGER,
    data_source TEXT NOT NULL DEFAULT 'local_runtime_cache',
    raw_json TEXT,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_weather_records_city_time
    ON weather_records (city_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS weather_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_uid TEXT NOT NULL UNIQUE,
    city_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    severity TEXT NOT NULL,
    urgency TEXT NOT NULL DEFAULT 'Unknown',
    certainty TEXT NOT NULL DEFAULT 'Unknown',
    event TEXT NOT NULL,
    headline TEXT NOT NULL,
    description TEXT NOT NULL,
    instruction TEXT,
    area_desc TEXT NOT NULL DEFAULT '',
    effective_at TEXT,
    onset_at TEXT,
    expires_at TEXT,
    ends_at TEXT,
    source_url TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    notified_at TEXT,
    fetched_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_weather_alerts_city_status
    ON weather_alerts (city_id, status);

CREATE TABLE IF NOT EXISTS radar_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL UNIQUE,
    host TEXT NOT NULL,
    generated_at INTEGER NOT NULL,
    frames_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    city_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_updated
    ON ai_conversations (updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'local_rule_engine',
    weather_context_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conv
    ON ai_messages (conversation_id, id ASC);
