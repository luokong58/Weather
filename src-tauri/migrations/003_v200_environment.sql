-- Weather v2.0.0 Incremental SQLite Migration
-- Migration 003: Dynamic Wallpaper, Weather Automation, Travel Planner, Event Bus Audit Log
-- Strictly additive: preserves all v1.0.0 and v1.5.0 user data and settings.

CREATE TABLE IF NOT EXISTS wallpaper_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'procedural_weather', -- procedural_weather | custom_image
    weather_scene TEXT NOT NULL DEFAULT 'any', -- any | clear | partly-cloudy | cloudy | fog | rain | snow | thunderstorm | sunrise | sunset | night
    image_path TEXT,
    fit_mode TEXT NOT NULL DEFAULT 'fill', -- fill | fit | stretch | center
    enabled INTEGER NOT NULL DEFAULT 1,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    data_source TEXT NOT NULL DEFAULT 'wallpaper_manager',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallpaper_profiles_scene
    ON wallpaper_profiles (weather_scene, enabled);

CREATE TABLE IF NOT EXISTS automation_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    schema_version TEXT NOT NULL DEFAULT '2.0',
    rule_version INTEGER NOT NULL DEFAULT 1,
    enabled INTEGER NOT NULL DEFAULT 1,
    trigger_json TEXT NOT NULL,
    conditions_json TEXT NOT NULL DEFAULT '[]',
    actions_json TEXT NOT NULL,
    cooldown_minutes INTEGER NOT NULL DEFAULT 60,
    max_retries INTEGER NOT NULL DEFAULT 1,
    last_triggered_at TEXT,
    data_source TEXT NOT NULL DEFAULT 'automation_engine',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_automation_rules_enabled
    ON automation_rules (enabled, updated_at DESC);

CREATE TABLE IF NOT EXISTS automation_executions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL,
    rule_version INTEGER NOT NULL DEFAULT 1,
    city_id INTEGER,
    event_id TEXT,
    dedup_key TEXT NOT NULL,
    is_test INTEGER NOT NULL DEFAULT 0,
    attempt INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL, -- success | skipped_cooldown | failed | retried_success
    trigger_summary TEXT NOT NULL,
    actions_executed_json TEXT NOT NULL DEFAULT '[]',
    error_message TEXT,
    executed_at TEXT NOT NULL,
    FOREIGN KEY (rule_id) REFERENCES automation_rules(id) ON DELETE CASCADE,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_automation_exec_rule_time
    ON automation_executions (rule_id, executed_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_exec_dedup
    ON automation_executions (dedup_key, executed_at DESC);

CREATE TABLE IF NOT EXISTS travel_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planning', -- planning | active | completed
    data_source TEXT NOT NULL DEFAULT 'travel_planner',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_travel_plans_dates
    ON travel_plans (start_date ASC, end_date ASC);

CREATE TABLE IF NOT EXISTS travel_destinations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL,
    city_name TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT '',
    admin1 TEXT NOT NULL DEFAULT '',
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'auto',
    arrival_date TEXT NOT NULL,
    departure_date TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (plan_id) REFERENCES travel_plans(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_travel_dest_plan
    ON travel_destinations (plan_id, sort_order ASC, arrival_date ASC);

CREATE TABLE IF NOT EXISTS travel_weather_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    destination_id INTEGER NOT NULL UNIQUE,
    data_source TEXT NOT NULL, -- open_meteo_forecast_16d | historical_climate_statistical_reference
    is_climate_estimate INTEGER NOT NULL DEFAULT 0,
    weather_score INTEGER NOT NULL DEFAULT 70,
    avg_temp_max REAL,
    avg_temp_min REAL,
    total_precip_mm REAL,
    rainy_days INTEGER NOT NULL DEFAULT 0,
    max_wind_kmh REAL,
    summary TEXT NOT NULL,
    packing_json TEXT NOT NULL DEFAULT '[]',
    activities_json TEXT NOT NULL DEFAULT '[]',
    daily_json TEXT NOT NULL DEFAULT '[]',
    disclaimer TEXT,
    evaluated_at TEXT NOT NULL,
    FOREIGN KEY (destination_id) REFERENCES travel_destinations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS weather_events_log (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    city_id INTEGER,
    occurred_at TEXT NOT NULL,
    source TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    schema_version TEXT NOT NULL DEFAULT '2.0'
);

CREATE INDEX IF NOT EXISTS idx_weather_events_time
    ON weather_events_log (occurred_at DESC);
