-- Weather v1.5.0 Incremental SQLite Migration
-- Migration 002: Intelligence, Ambient Themes, Lifestyle, Time Machine, Calendar, Copilot, Confidence
-- Strictly additive: preserves all v1.0.0 user data and settings.

CREATE TABLE IF NOT EXISTS desktop_themes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'weather', -- weather | sunrise | sunset | night | custom
    trigger_scene TEXT NOT NULL DEFAULT 'clear',
    time_phase TEXT NOT NULL DEFAULT 'any', -- any | sunrise | day | sunset | night
    gradient_css TEXT NOT NULL,
    accent_color TEXT NOT NULL DEFAULT '#38bdf8',
    surface_opacity REAL NOT NULL DEFAULT 0.90,
    animation_intensity TEXT NOT NULL DEFAULT 'normal', -- off | low | normal
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 0,
    data_source TEXT NOT NULL DEFAULT 'weather_ambient',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_desktop_themes_category
    ON desktop_themes (category, time_phase);

CREATE TABLE IF NOT EXISTS lifestyle_recommendations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    category TEXT NOT NULL, -- clothing | exercise | commute | laundry | photography | outdoor
    score INTEGER NOT NULL,
    level TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    ai_explanation TEXT,
    evidence_json TEXT NOT NULL,
    data_source TEXT NOT NULL DEFAULT 'lifestyle_rule_engine',
    computed_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lifestyle_city_category
    ON lifestyle_recommendations (city_id, category);
CREATE INDEX IF NOT EXISTS idx_lifestyle_computed
    ON lifestyle_recommendations (computed_at DESC);

CREATE TABLE IF NOT EXISTS timeline_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    snapshot_date TEXT NOT NULL,
    source_kind TEXT NOT NULL, -- historical_reanalysis | historical_forecast | local_record
    temp_max REAL,
    temp_min REAL,
    temp_mean REAL,
    precipitation_sum REAL,
    wind_speed_max REAL,
    weather_code INTEGER,
    payload_json TEXT,
    data_source TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_timeline_city_date_source
    ON timeline_snapshots (city_id, snapshot_date, source_kind);
CREATE INDEX IF NOT EXISTS idx_timeline_city_date
    ON timeline_snapshots (city_id, snapshot_date DESC);

CREATE TABLE IF NOT EXISTS annual_weather_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    year INTEGER NOT NULL,
    days_analyzed INTEGER NOT NULL DEFAULT 0,
    report_json TEXT NOT NULL,
    wrapped_poster_json TEXT NOT NULL,
    data_source TEXT NOT NULL DEFAULT 'open_meteo_historical_reanalysis',
    generated_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_annual_reports_city_year
    ON annual_weather_reports (city_id, year);

CREATE TABLE IF NOT EXISTS calendar_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    provider TEXT NOT NULL, -- local | ics | outlook | google
    source_url TEXT,
    access_scope TEXT NOT NULL DEFAULT 'read_only',
    auth_status TEXT NOT NULL DEFAULT 'connected', -- connected | revoked | unconfigured | error
    enabled INTEGER NOT NULL DEFAULT 1,
    last_synced_at TEXT,
    last_error TEXT,
    data_source TEXT NOT NULL DEFAULT 'calendar_service',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_calendar_sources_provider
    ON calendar_sources (provider, enabled);

CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL,
    external_uid TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    location TEXT,
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    all_day INTEGER NOT NULL DEFAULT 0,
    city_id INTEGER,
    data_source TEXT NOT NULL DEFAULT 'calendar_service',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (source_id) REFERENCES calendar_sources(id) ON DELETE CASCADE,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_calendar_events_source_uid
    ON calendar_events (source_id, external_uid);
CREATE INDEX IF NOT EXISTS idx_calendar_events_time
    ON calendar_events (start_at ASC, end_at ASC);

CREATE TABLE IF NOT EXISTS calendar_weather_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL UNIQUE,
    city_id INTEGER,
    risk_level TEXT NOT NULL DEFAULT 'low', -- low | medium | high | unknown
    summary TEXT NOT NULL,
    temp_expected REAL,
    precip_probability REAL,
    wind_speed REAL,
    weather_code INTEGER,
    data_source TEXT NOT NULL DEFAULT 'open_meteo_forecast',
    evaluated_at TEXT NOT NULL,
    FOREIGN KEY (event_id) REFERENCES calendar_events(id) ON DELETE CASCADE,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ai_contexts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER,
    city_id INTEGER,
    context_type TEXT NOT NULL DEFAULT 'copilot_snapshot',
    schema_version TEXT NOT NULL DEFAULT '2.0',
    context_json TEXT NOT NULL,
    data_source TEXT NOT NULL DEFAULT 'ai_copilot',
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE SET NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_contexts_conv
    ON ai_contexts (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_action_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER,
    city_id INTEGER,
    intent TEXT NOT NULL,
    mode TEXT NOT NULL, -- ai_api | local_rule_engine
    status TEXT NOT NULL, -- success | fallback | error
    latency_ms INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL,
    data_source TEXT NOT NULL DEFAULT 'ai_copilot',
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE SET NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_action_logs_created
    ON ai_action_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS forecast_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    model_name TEXT NOT NULL,
    run_time TEXT NOT NULL,
    target_date TEXT NOT NULL,
    predicted_temp_max REAL,
    predicted_temp_min REAL,
    predicted_precip_sum REAL,
    predicted_precip_prob REAL,
    predicted_wind_max REAL,
    payload_json TEXT,
    data_source TEXT NOT NULL DEFAULT 'open_meteo_forecast',
    created_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_forecast_runs_unique
    ON forecast_runs (city_id, model_name, run_time, target_date);
CREATE INDEX IF NOT EXISTS idx_forecast_runs_city_target
    ON forecast_runs (city_id, target_date DESC);

CREATE TABLE IF NOT EXISTS forecast_verifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id INTEGER NOT NULL,
    model_name TEXT NOT NULL,
    target_date TEXT NOT NULL,
    lead_days INTEGER NOT NULL DEFAULT 1,
    predicted_temp_max REAL,
    observed_temp_max REAL,
    temp_max_abs_error REAL,
    predicted_temp_min REAL,
    observed_temp_min REAL,
    temp_min_abs_error REAL,
    predicted_precip_sum REAL,
    observed_precip_sum REAL,
    precip_abs_error REAL,
    observation_source TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_forecast_verifications_unique
    ON forecast_verifications (city_id, model_name, target_date, lead_days);
CREATE INDEX IF NOT EXISTS idx_forecast_verifications_city
    ON forecast_verifications (city_id, verified_at DESC);

CREATE TABLE IF NOT EXISTS data_source_status (
    source_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    model_version TEXT NOT NULL DEFAULT 'unknown',
    status TEXT NOT NULL DEFAULT 'unknown', -- healthy | degraded | offline | mock | unknown
    last_success_at TEXT,
    last_attempt_at TEXT,
    latency_ms INTEGER,
    data_delay_seconds INTEGER,
    last_error TEXT,
    updated_at TEXT NOT NULL
);
