# Weather v2.0.0 — Database Specification (`DATABASE.md`)

> **Database Engine:** SQLite 3 (statically bundled via `rusqlite 0.32` with `bundled` and `backup` features)  
> **Schema Version:** `3` (`001_init.sql` + `002_v150_intelligence.sql` + `003_v200_environment.sql`)  
> **Total Tables:** **29 tables** (`10` v1.0.0 core + `12` v1.5.0 intelligence + `7` v2.0.0 desktop environment & event log)  
> **Encoding:** UTF-8 · **Timestamps:** ISO 8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`) unless noted as city-local date/time

---

## 1. Storage Paths & Operating Modes

Weather resolves its SQLite database file path deterministically at startup in `src-tauri/src/database/mod.rs` (`resolve_db_path_from`) using the following precedence order:

| Priority | Mode | Database Path | Trigger / Condition |
| :---: | :--- | :--- | :--- |
| 1 | **Isolated Test Override** | `$WEATHER_DB_PATH` | Environment variable `WEATHER_DB_PATH` is set (non-empty). Used by `cargo test` and isolated E2E runs (`tempfile`) so tests never read or mutate user data. |
| 2 | **Portable Mode** | `<exe_dir>/WeatherData/weather.db` | Triggered when launched with `--portable`, when the executable filename contains `portable` (e.g., `Weather_2.0.0_portable.exe`), or when a `portable.flag` file exists beside the executable. |
| 3 | **Standard Installed Mode (Default)** | `%APPDATA%/com.weather.desktop/weather.db` | Default for NSIS per-user installation (`identifier: "com.weather.desktop"` in `tauri.conf.json`). Parent directory is created automatically on first launch. |

### Companion Files & Directories
- **WAL Companion Files:** While running in `WAL` mode, `weather.db-wal` and `weather.db-shm` exist transiently beside `weather.db`. Never copy `weather.db` with a raw file copy while Weather is running — always use the built-in **SQLite Online Backup** (`backup_database`).
- **Dynamic Wallpaper Output Directory:** When Dynamic Wallpaper renders procedural weather PNGs (`v2.0.0`), atomic outputs are written to `<db_dir>/wallpapers/weather_live_{scene}_{phase}.png` (`%APPDATA%/com.weather.desktop/wallpapers/` or `<exe_dir>/WeatherData/wallpapers/`). Custom user wallpaper images are never copied over or modified.

### Runtime Introspection (`DatabaseInfo`)
The Settings view and `get_database_info` IPC command expose live storage telemetry:

| Field (`camelCase`) | Rust Type | Description |
| :--- | :--- | :--- |
| `dbPath` | `String` | Absolute filesystem path to the active `weather.db` |
| `isPortable` | `bool` | `true` when running from `./WeatherData/weather.db` |
| `sizeBytes` | `u64` | Current database file size in bytes |
| `cityCount` | `i64` | Row count in `cities` |
| `cacheCount` | `i64` | Combined row count in `weather_cache` + `radar_cache` |
| `historyCount` | `i64` | Row count in `weather_history` |
| `recordCount` | `i64` | Row count in `weather_records` |
| `alertCount` | `i64` | Row count in `weather_alerts` |
| `schemaVersion` | `i32` | Highest applied version in `schema_migrations` (`3` in v2.0.0) |

---

## 2. SQLite Configuration, Migrations & Upgrade Safety

### 2.1 Mandatory Connection Pragmas
Every SQLite connection immediately enforces:

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

- **`journal_mode = WAL`**: Enables concurrent UI reads alongside background refreshes and Event Bus audit writes with crash resilience.
- **`foreign_keys = ON`**: Enforces `ON DELETE CASCADE` (automatic cleanup of child cache, history, alerts, lifestyle cards, calendar events/links, automation logs, travel destinations/snapshots) and `ON DELETE SET NULL` (preserving AI conversations, AI contexts/action logs, calendar events, and automation execution history when a referenced city is deleted).
- **`busy_timeout = 5000`**: Retries write lock acquisition for up to 5,000 ms under concurrent background refreshes.

### 2.2 Three-Stage Incremental Migrations (`schema_migrations`)

| Version | Migration Name | SQL File | Tables Added | Cumulative Tables |
| :---: | :--- | :--- | :---: | :---: |
| `1` | `001_init` | `src-tauri/migrations/001_init.sql` | `10` | `10` |
| `2` | `002_v150_intelligence` | `src-tauri/migrations/002_v150_intelligence.sql` | `12` | `22` |
| `3` | `003_v200_environment` | `src-tauri/migrations/003_v200_environment.sql` | `7` | `29` |

Each pending migration executes in ascending order inside an atomic SQLite transaction (`BEGIN ... COMMIT`). On failure, the transaction rolls back completely and surfaces `AppError::Database`.

### 2.3 Lossless In-Place Upgrade Guarantee (`v1.0.0` → `v1.5.0` → `v2.0.0`)
- **Strictly Additive Migrations:** Both `002_v150_intelligence.sql` and `003_v200_environment.sql` exclusively execute `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`. Zero existing `v1.0.0` tables or rows (`cities`, `user_settings`, `weather_cache`, `weather_history`, `weather_records`, `weather_alerts`, `radar_cache`, `ai_conversations`, `ai_messages`) are ever dropped, truncated, or mutated destructively.
- **Idempotent Built-In Seeding (`seed_v2_defaults_on_conn`):** After migrations succeed, Weather seeds built-in defaults only when the target table is empty:
  - `6` built-in desktop themes in `desktop_themes`
  - `3` built-in procedural wallpaper profiles in `wallpaper_profiles`
  - `1` default local calendar source (`本地天气日程`) in `calendar_sources`
  - `2` starter automation rule templates in `automation_rules` (**both `enabled = 0` by default**)
- **Legacy Backup Restore Compatibility:** Restoring a `v1.0.0` `.db` backup via `restore_database` automatically re-applies pragmas, runs migrations `002` + `003`, and runs `seed_v2_defaults_on_conn` so older backups upgrade cleanly to Schema `v3`.
- **100% Parameterized SQL & Zero Plaintext Secrets:** Every SQL statement uses bound parameters (`params![]`). BYOK AI API keys are stored exclusively in **Windows Credential Manager** (`keyring`, service `com.weather.desktop`, account `ai_api_key`) and never written to SQLite.
- **Cache Purge Boundary:** `clear_weather_cache` only deletes transient rows from `weather_cache` and `radar_cache`, preserving all user data, rules, calendars, travel plans, historical archives, and AI threads.

---

## 3. Entity-Relationship Diagram (All 29 Tables)

```mermaid
erDiagram
    schema_migrations {
        INTEGER version PK "Migration version 1..3"
        TEXT name "Migration identifier"
        TEXT applied_at "UTC ISO 8601"
    }

    user_settings {
        TEXT key PK "Preference key"
        TEXT value "Scalar or JSON value"
        TEXT updated_at "UTC ISO 8601"
    }

    radar_cache {
        INTEGER id PK
        TEXT provider UK "e.g. rainviewer"
        TEXT host "Dynamic tile CDN host"
        INTEGER generated_at "Unix epoch"
        TEXT frames_json "RadarFrame array"
        TEXT expires_at "UTC ISO 8601"
    }

    desktop_themes {
        INTEGER id PK
        TEXT slug UK "Theme identifier"
        TEXT category "weather sunrise sunset night custom"
        TEXT data_source "weather_ambient"
        INTEGER is_active "0 or 1"
    }

    wallpaper_profiles {
        INTEGER id PK
        TEXT mode "procedural_weather or custom_image"
        TEXT weather_scene "Scene matcher"
        TEXT image_path "Nullable user path"
        TEXT data_source "wallpaper_manager"
    }

    data_source_status {
        TEXT source_id PK "Upstream source key"
        TEXT model_version "Model or provider version"
        TEXT status "healthy degraded offline mock unknown"
        INTEGER latency_ms "Measured HTTP latency"
        INTEGER data_delay_seconds "Archive or feed lag"
    }

    weather_events_log {
        TEXT event_id PK "UUID v4"
        TEXT event_type "WeatherUpdated AlertTriggered etc"
        INTEGER city_id "Logical city reference"
        TEXT source "Originating service or provider"
        TEXT schema_version "2.0"
        TEXT occurred_at "UTC ISO 8601"
    }

    cities {
        INTEGER id PK
        TEXT name "Canonical name"
        TEXT country_code "ISO-3166 alpha-2"
        REAL latitude "WGS84 lat"
        REAL longitude "WGS84 lon"
        TEXT timezone "IANA tz or auto"
        INTEGER is_default "0 or 1"
    }

    weather_cache {
        INTEGER id PK
        INTEGER city_id FK
        TEXT cache_type "forecast_bundle alerts_check confidence_report"
        TEXT data_source "Provenance tag"
        TEXT expires_at "UTC ISO 8601"
    }

    weather_history {
        INTEGER id PK
        INTEGER city_id FK
        TEXT date "YYYY-MM-DD"
        REAL temp_max "Daily max C"
        REAL temp_min "Daily min C"
        TEXT data_source "open_meteo_historical_reanalysis"
    }

    weather_records {
        INTEGER id PK
        INTEGER city_id FK
        TEXT recorded_at "UTC ISO 8601"
        REAL temperature "Observed temp C"
        TEXT data_source "local_runtime_cache"
    }

    weather_alerts {
        INTEGER id PK
        TEXT alert_uid UK "Provider-unique ID"
        INTEGER city_id FK
        TEXT provider "cma nws meteoalarm jma"
        TEXT severity "Extreme Severe Moderate Minor Unknown"
        TEXT status "active or resolved"
    }

    ai_conversations {
        INTEGER id PK
        TEXT title "Thread title"
        INTEGER city_id FK "Nullable SET NULL"
        TEXT updated_at "UTC ISO 8601"
    }

    ai_messages {
        INTEGER id PK
        INTEGER conversation_id FK
        TEXT role "user or assistant"
        TEXT mode "ai_api or local_rule_engine"
        TEXT weather_context_json "Grounded snapshot"
    }

    ai_contexts {
        INTEGER id PK
        INTEGER conversation_id FK "Nullable SET NULL"
        INTEGER city_id FK "Nullable SET NULL"
        TEXT schema_version "2.0"
        TEXT data_source "ai_copilot"
    }

    ai_action_logs {
        INTEGER id PK
        INTEGER conversation_id FK "Nullable SET NULL"
        INTEGER city_id FK "Nullable SET NULL"
        TEXT intent "Scenario intent"
        TEXT mode "ai_api or local_rule_engine"
        TEXT status "success fallback error"
        TEXT data_source "ai_copilot"
    }

    lifestyle_recommendations {
        INTEGER id PK
        INTEGER city_id FK
        TEXT category "clothing exercise commute laundry photography outdoor"
        INTEGER score "0..100"
        TEXT data_source "lifestyle_rule_engine"
    }

    timeline_snapshots {
        INTEGER id PK
        INTEGER city_id FK
        TEXT snapshot_date "YYYY-MM-DD"
        TEXT source_kind "historical_reanalysis historical_forecast local_record"
        TEXT data_source "Origin provenance"
    }

    annual_weather_reports {
        INTEGER id PK
        INTEGER city_id FK
        INTEGER year "1940..present"
        TEXT data_source "open_meteo_historical_reanalysis"
    }

    forecast_runs {
        INTEGER id PK
        INTEGER city_id FK
        TEXT model_name "Model identifier"
        TEXT run_time "Forecast run timestamp"
        TEXT target_date "YYYY-MM-DD"
        TEXT data_source "open_meteo_forecast"
    }

    forecast_verifications {
        INTEGER id PK
        INTEGER city_id FK
        TEXT model_name "Verified model"
        TEXT target_date "YYYY-MM-DD"
        INTEGER lead_days "Lead horizon in days"
        TEXT observation_source "Reanalysis or observation source"
    }

    calendar_sources {
        INTEGER id PK
        TEXT provider "local ics outlook google"
        TEXT access_scope "read_only"
        TEXT auth_status "connected revoked unconfigured error"
        TEXT data_source "calendar_service"
    }

    calendar_events {
        INTEGER id PK
        INTEGER source_id FK
        TEXT external_uid "RFC 5545 UID"
        INTEGER city_id FK "Nullable SET NULL"
        TEXT start_at "ISO 8601"
        TEXT data_source "calendar_service"
    }

    calendar_weather_links {
        INTEGER id PK
        INTEGER event_id FK "UNIQUE 1:1"
        INTEGER city_id FK "Nullable SET NULL"
        TEXT risk_level "low medium high unknown"
        TEXT data_source "open_meteo_forecast"
    }

    automation_rules {
        INTEGER id PK
        TEXT schema_version "2.0"
        INTEGER rule_version "Auto-incrementing"
        INTEGER enabled "0 or 1"
        TEXT data_source "automation_engine"
    }

    automation_executions {
        INTEGER id PK
        INTEGER rule_id FK
        INTEGER city_id FK "Nullable SET NULL"
        TEXT dedup_key "Cooldown dedup key"
        TEXT status "success skipped_cooldown failed retried_success"
    }

    travel_plans {
        INTEGER id PK
        TEXT title "Plan title"
        TEXT start_date "YYYY-MM-DD"
        TEXT end_date "YYYY-MM-DD"
        TEXT data_source "travel_planner"
    }

    travel_destinations {
        INTEGER id PK
        INTEGER plan_id FK
        TEXT city_name "Destination city"
        TEXT arrival_date "YYYY-MM-DD"
        TEXT departure_date "YYYY-MM-DD"
    }

    travel_weather_snapshots {
        INTEGER id PK
        INTEGER destination_id FK "UNIQUE 1:1"
        TEXT data_source "open_meteo_forecast_16d or historical_climate_statistical_reference"
        INTEGER is_climate_estimate "0 or 1"
        INTEGER weather_score "0..100"
    }

    cities ||--o{ weather_cache : "caches (CASCADE)"
    cities ||--o{ weather_history : "reanalysis days (CASCADE)"
    cities ||--o{ weather_records : "runtime snapshots (CASCADE)"
    cities ||--o{ weather_alerts : "alerts (CASCADE)"
    cities ||--o{ lifestyle_recommendations : "6 dimensions (CASCADE)"
    cities ||--o{ timeline_snapshots : "3-source timeline (CASCADE)"
    cities ||--o{ annual_weather_reports : "annual wrapped (CASCADE)"
    cities ||--o{ forecast_runs : "forecast archive (CASCADE)"
    cities ||--o{ forecast_verifications : "MAE records (CASCADE)"
    cities |o--o{ ai_conversations : "context (SET NULL)"
    cities |o--o{ ai_contexts : "snapshot (SET NULL)"
    cities |o--o{ ai_action_logs : "audit (SET NULL)"
    cities |o--o{ calendar_events : "location (SET NULL)"
    cities |o--o{ calendar_weather_links : "forecast link (SET NULL)"
    cities |o--o{ automation_executions : "target city (SET NULL)"
    ai_conversations ||--o{ ai_messages : "messages (CASCADE)"
    ai_conversations |o--o{ ai_contexts : "snapshots (SET NULL)"
    ai_conversations |o--o{ ai_action_logs : "logs (SET NULL)"
    calendar_sources ||--o{ calendar_events : "owns events (CASCADE)"
    calendar_events ||--o| calendar_weather_links : "risk assessment (CASCADE)"
    automation_rules ||--o{ automation_executions : "audit runs (CASCADE)"
    travel_plans ||--o{ travel_destinations : "stops (CASCADE)"
    travel_destinations ||--o| travel_weather_snapshots : "weather score (CASCADE)"
```

---

## 4. Complete Table-by-Table Reference (All 29 Tables)

### Part A — v1.0.0 Core Schema (`001_init.sql`, 10 Tables)

#### 4.1 `schema_migrations`
Tracks applied SQL migrations in strictly ascending order.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `version` | `INTEGER` | `PRIMARY KEY` | — | Monotonic version (`1`, `2`, `3`) |
| `name` | `TEXT` | `NOT NULL` | — | Migration identifier (`001_init`, `002_v150_intelligence`, `003_v200_environment`) |
| `applied_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 timestamp |

---

#### 4.2 `cities`
User-saved cities, default selection, manual ordering, and WinRT auto-located locations.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Surrogate city ID |
| `name` | `TEXT` | `NOT NULL` | — | Canonical city name |
| `local_name` | `TEXT` | Nullable | `NULL` | Localized display name |
| `country` | `TEXT` | `NOT NULL` | `''` | Country or region display name |
| `country_code` | `TEXT` | `NOT NULL` | `''` | ISO 3166-1 alpha-2 code (used by alert provider router) |
| `admin1` | `TEXT` | `NOT NULL` | `''` | Province, state, or prefecture |
| `latitude` | `REAL` | `NOT NULL` | — | WGS84 latitude |
| `longitude` | `REAL` | `NOT NULL` | — | WGS84 longitude |
| `timezone` | `TEXT` | `NOT NULL` | `'auto'` | IANA timezone identifier or `'auto'` |
| `is_default` | `INTEGER` | `NOT NULL` | `0` | `1` = default active city |
| `sort_order` | `INTEGER` | `NOT NULL` | `0` | Display priority index |
| `is_auto_located` | `INTEGER` | `NOT NULL` | `0` | `1` = added via WinRT geolocation |
| `created_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |
| `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_cities_coords` (**UNIQUE**): `(ROUND(latitude, 4), ROUND(longitude, 4))` — Prevents duplicate city entries across search languages.
- `idx_cities_sort`: `(sort_order ASC, id ASC)`.

---

#### 4.3 `user_settings`
Key-value store backing `UserSettings` plus internal v2.0.0 runtime flags.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `key` | `TEXT` | `PRIMARY KEY` | — | Setting key |
| `value` | `TEXT` | `NOT NULL` | — | Stringified scalar or JSON value |
| `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Persisted Keys & Defaults:**
- **v1.0.0 Core Keys:** `language` (`"zh-CN"`), `temperature_unit` (`"celsius"`), `wind_speed_unit` (`"kmh"`), `auto_location_enabled` (`false`), `auto_refresh_minutes` (`15`), `widget_size` (`"medium"`), `widget_opacity` (`0.92`), `always_on_top` (`true`), `position_locked` (`false`), `launch_at_startup` (`false`), `animations_enabled` (`true`), `reduce_motion` (`false`), `low_power_mode` (`false`), `notifications_enabled` (`true`), `alert_min_severity` (`"Moderate"`), `ai_base_url` (`"https://api.openai.com/v1"`), `ai_model` (`"gpt-4o-mini"`), `ai_temperature` (`0.4`), `window_mode` (`"compact"`), `window_x`/`window_y`/`window_width`/`window_height` (`null`), `cities_seeded` (`"1"`).
- **v1.5.0 / v2.0.0 Ambient & Wallpaper Keys:** `ambient_auto_theme` (`"true"`), `wallpaper_auto_switch` (`"true"`), `wallpaper_low_power` (`"false"`), `wallpaper_restore_on_exit` (`"true"`).
- **Security Note:** `ai_api_key` is never stored in `user_settings`.

---

#### 4.4 `weather_cache`
Ephemeral TTL JSON cache for forecasts, alert check cooldowns, and confidence reports.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `cache_type` | `TEXT` | `NOT NULL` | — | Bucket key (`forecast_bundle`, `alerts_check`, `confidence_report`) |
| `payload_json` | `TEXT` | `NOT NULL` | — | Serialized JSON payload |
| `data_source` | `TEXT` | `NOT NULL` | — | **Provenance:** upstream source tag (`open_meteo_forecast`, `confidence_engine`, provider ID) |
| `fetched_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |
| `expires_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 TTL expiry |

**Indexes:**
- `idx_weather_cache_city_type` (**UNIQUE**): `(city_id, cache_type)`
- `idx_weather_cache_expires`: `(expires_at)`

---

#### 4.5 `weather_history`
Persistent daily historical meteorological reanalysis cache (Open-Meteo Archive / ERA5).

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `date` | `TEXT` | `NOT NULL` | — | City local date (`YYYY-MM-DD`) |
| `temp_max`, `temp_min`, `temp_mean` | `REAL` | Nullable | `NULL` | Daily max/min/mean temperature (°C) |
| `precipitation_sum`, `rain_sum`, `snowfall_sum` | `REAL` | Nullable | `NULL` | Daily precip (mm), rain (mm), snowfall (cm) |
| `wind_speed_max` | `REAL` | Nullable | `NULL` | Daily max 10m wind speed (km/h) |
| `weather_code` | `INTEGER` | Nullable | `NULL` | Dominant WMO code |
| `sunrise`, `sunset` | `TEXT` | Nullable | `NULL` | City local sunrise/sunset ISO timestamps |
| `data_source` | `TEXT` | `NOT NULL` | `'open_meteo_historical_reanalysis'` | **Provenance:** distinguishes reanalysis from local snapshots |
| `fetched_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_weather_history_unique` (**UNIQUE**): `(city_id, date, data_source)`
- `idx_weather_history_city_date`: `(city_id, date DESC)`

---

#### 4.6 `weather_records`
Append-only local runtime observation log captured during live weather refreshes (throttled to at most once every 10 minutes per city).

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `recorded_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 capture timestamp |
| `temperature` | `REAL` | `NOT NULL` | — | Observed 2m temperature (°C) |
| `apparent_temperature`, `humidity`, `precipitation`, `wind_speed`, `pressure` | `REAL` | Nullable | `NULL` | Snapshot atmospheric metrics |
| `weather_code` | `INTEGER` | Nullable | `NULL` | WMO code |
| `data_source` | `TEXT` | `NOT NULL` | `'local_runtime_cache'` | **Provenance:** marks local runtime capture |
| `raw_json` | `TEXT` | Nullable | `NULL` | Full serialized `CurrentWeather` snapshot |

**Indexes:**
- `idx_weather_records_city_time`: `(city_id, recorded_at DESC)`

---

#### 4.7 `weather_alerts`
Official regional severe weather alerts across all 4 integrated providers (`cma`, `nws`, `meteoalarm`, `jma`) with deduplication and active/resolved lifecycle tracking.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `alert_uid` | `TEXT` | `NOT NULL UNIQUE` | — | Globally unique provider alert ID (dedup key) |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `provider` | `TEXT` | `NOT NULL` | — | **Provenance:** official alert provider ID (`cma`, `nws`, `meteoalarm`, `jma`) |
| `severity` | `TEXT` | `NOT NULL` | — | Normalized CAP severity (`Extreme`, `Severe`, `Moderate`, `Minor`, `Unknown`) |
| `urgency`, `certainty` | `TEXT` | `NOT NULL` | `'Unknown'` | CAP urgency & certainty |
| `event`, `headline`, `description` | `TEXT` | `NOT NULL` | — | Official alert title, headline, and body |
| `instruction` | `TEXT` | Nullable | `NULL` | Public safety instructions |
| `area_desc` | `TEXT` | `NOT NULL` | `''` | Affected geographic region |
| `effective_at`, `onset_at`, `expires_at`, `ends_at` | `TEXT` | Nullable | `NULL` | Alert lifecycle timestamps |
| `source_url` | `TEXT` | Nullable | `NULL` | Official agency bulletin link |
| `status` | `TEXT` | `NOT NULL` | `'active'` | `'active'` or `'resolved'` |
| `notified_at` | `TEXT` | Nullable | `NULL` | Windows toast notification timestamp (`NULL` = unnotified) |
| `fetched_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- Implicit `UNIQUE` index on `alert_uid`
- `idx_weather_alerts_city_status`: `(city_id, status)`

---

#### 4.8 `radar_cache`
Caches the RainViewer public weather radar manifest (`weather-maps.json`).

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `provider` | `TEXT` | `NOT NULL UNIQUE` | — | **Provenance:** `'rainviewer'` |
| `host` | `TEXT` | `NOT NULL` | — | Dynamic RainViewer CDN host |
| `generated_at` | `INTEGER` | `NOT NULL` | — | Upstream manifest Unix timestamp |
| `frames_json` | `TEXT` | `NOT NULL` | — | Cached raw manifest / frames JSON |
| `fetched_at`, `expires_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 timestamps (5-minute TTL) |

---

#### 4.9 `ai_conversations`
Multi-turn conversation threads shared by the AI Copilot Sidebar and Full AI Chat view.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Conversation ID |
| `title` | `TEXT` | `NOT NULL` | — | Thread display title |
| `city_id` | `INTEGER` | Nullable, `FK -> cities(id) ON DELETE SET NULL` | `NULL` | Primary city (preserved as `NULL` if city deleted) |
| `created_at`, `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_ai_conversations_updated` on `(updated_at DESC)`.

---

#### 4.10 `ai_messages`
Individual prompts and replies with execution mode provenance and injected grounded weather context.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Message ID |
| `conversation_id` | `INTEGER` | `NOT NULL`, `FK -> ai_conversations(id) ON DELETE CASCADE` | — | Parent thread |
| `role` | `TEXT` | `NOT NULL` | — | `'user'` or `'assistant'` |
| `content` | `TEXT` | `NOT NULL` | — | Message body |
| `mode` | `TEXT` | `NOT NULL` | `'local_rule_engine'` | **Provenance:** `'ai_api'` or `'local_rule_engine'` |
| `weather_context_json` | `TEXT` | Nullable | `NULL` | Grounded JSON snapshot injected into prompt |
| `created_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_ai_messages_conv` on `(conversation_id, id ASC)`.

---

### Part B — v1.5.0 Intelligence Upgrade Schema (`002_v150_intelligence.sql`, 12 Tables)

#### 4.11 `desktop_themes`
Built-in (6) and custom Weather Ambient desktop themes with solar/scene matching metadata.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Theme ID |
| `slug` | `TEXT` | `NOT NULL UNIQUE` | — | Stable slug (e.g., `weather-auto-clear`, `weather-sunrise-gold`, `weather-sunset-amber`, `weather-night-indigo`, `weather-rain-slate`, `weather-snow-frost`) |
| `name` | `TEXT` | `NOT NULL` | — | Display name |
| `category` | `TEXT` | `NOT NULL` | `'weather'` | `'weather'` \| `'sunrise'` \| `'sunset'` \| `'night'` \| `'custom'` |
| `trigger_scene` | `TEXT` | `NOT NULL` | `'clear'` | WMO weather scene matcher |
| `time_phase` | `TEXT` | `NOT NULL` | `'any'` | `'any'` \| `'sunrise'` \| `'day'` \| `'sunset'` \| `'night'` |
| `gradient_css` | `TEXT` | `NOT NULL` | — | CSS linear-gradient definition |
| `accent_color` | `TEXT` | `NOT NULL` | `'#38bdf8'` | Accent hex token |
| `surface_opacity` | `REAL` | `NOT NULL` | `0.90` | Glass surface opacity |
| `animation_intensity` | `TEXT` | `NOT NULL` | `'normal'` | `'off'` \| `'low'` \| `'normal'` |
| `is_builtin`, `is_active` | `INTEGER` | `NOT NULL` | `0` | Built-in protection & currently active flag |
| `data_source` | `TEXT` | `NOT NULL` | `'weather_ambient'` | **Provenance:** theme engine source |
| `created_at`, `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_desktop_themes_category` on `(category, time_phase)`.

---

#### 4.12 `lifestyle_recommendations`
Persisted 6-dimension Weather Lifestyle Engine scores, tips, traceable weather evidence, and optional AI explanations.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `category` | `TEXT` | `NOT NULL` | — | `'clothing'` \| `'exercise'` \| `'commute'` \| `'laundry'` \| `'photography'` \| `'outdoor'` |
| `score` | `INTEGER` | `NOT NULL` | — | Deterministic suitability score (`0..100`) |
| `level`, `title`, `summary` | `TEXT` | `NOT NULL` | — | Rating tier, display title, and summary |
| `ai_explanation` | `TEXT` | Nullable | `NULL` | Optional BYOK AI or local rule narrative |
| `evidence_json` | `TEXT` | `NOT NULL` | — | JSON envelope containing `evidence: WeatherEvidence[]` and `tips: string[]` |
| `data_source` | `TEXT` | `NOT NULL` | `'lifestyle_rule_engine'` | **Provenance:** lifestyle computation source |
| `computed_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_lifestyle_city_category` (**UNIQUE**): `(city_id, category)`
- `idx_lifestyle_computed`: `(computed_at DESC)`

---

#### 4.13 `timeline_snapshots`
Strictly source-tagged daily snapshots backing the Weather Time Machine three-source timeline.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `snapshot_date` | `TEXT` | `NOT NULL` | — | Calendar date (`YYYY-MM-DD`) |
| `source_kind` | `TEXT` | `NOT NULL` | — | **Provenance Kind:** `'historical_reanalysis'` \| `'historical_forecast'` \| `'local_record'` |
| `temp_max`, `temp_min`, `temp_mean`, `precipitation_sum`, `wind_speed_max` | `REAL` | Nullable | `NULL` | Daily metrics |
| `weather_code` | `INTEGER` | Nullable | `NULL` | WMO code |
| `payload_json` | `TEXT` | Nullable | `NULL` | Envelope storing localized `sourceLabel` |
| `data_source` | `TEXT` | `NOT NULL` | — | **Provenance:** specific upstream or local dataset identifier |
| `recorded_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_timeline_city_date_source` (**UNIQUE**): `(city_id, snapshot_date, source_kind)`
- `idx_timeline_city_date`: `(city_id, snapshot_date DESC)`

---

#### 4.14 `annual_weather_reports`
Cached annual climate reports and deterministic Weather Wrapped poster payloads (1940 to present).

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `year` | `INTEGER` | `NOT NULL` | — | Calendar year (`>= 1940`) |
| `days_analyzed` | `INTEGER` | `NOT NULL` | `0` | Number of valid reanalysis days aggregated |
| `report_json` | `TEXT` | `NOT NULL` | — | Full serialized `AnnualWeatherReport` |
| `wrapped_poster_json` | `TEXT` | `NOT NULL` | — | Serialized `WrappedPosterData` (persona, gradient, highlights, provenance badge) |
| `data_source` | `TEXT` | `NOT NULL` | `'open_meteo_historical_reanalysis'` | **Provenance:** reanalysis archive attribution |
| `generated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_annual_reports_city_year` (**UNIQUE**) on `(city_id, year)`.

---

#### 4.15 `calendar_sources`
Local calendar and external read-only calendar subscriptions (`ics`, `outlook`, `google`).

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Source ID |
| `name` | `TEXT` | `NOT NULL` | — | Display name (default seeded local source: `本地天气日程`) |
| `provider` | `TEXT` | `NOT NULL` | — | `'local'` \| `'ics'` \| `'outlook'` \| `'google'` |
| `source_url` | `TEXT` | Nullable | `NULL` | Read-only HTTP(S) `.ics` URL (wiped to `NULL` on revoke) |
| `access_scope` | `TEXT` | `NOT NULL` | `'read_only'` | Enforced least-privilege scope (`'read_only'`) |
| `auth_status` | `TEXT` | `NOT NULL` | `'connected'` | `'connected'` \| `'revoked'` \| `'unconfigured'` \| `'error'` |
| `enabled` | `INTEGER` | `NOT NULL` | `1` | Enable flag |
| `last_synced_at`, `last_error` | `TEXT` | Nullable | `NULL` | Sync telemetry and last error reason |
| `data_source` | `TEXT` | `NOT NULL` | `'calendar_service'` | **Provenance:** calendar subsystem tag |
| `created_at`, `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_calendar_sources_provider` on `(provider, enabled)`.

---

#### 4.16 `calendar_events`
Local and imported RFC 5545 `VEVENT` records.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Event ID |
| `source_id` | `INTEGER` | `NOT NULL`, `FK -> calendar_sources(id) ON DELETE CASCADE` | — | Owning calendar source |
| `external_uid` | `TEXT` | `NOT NULL` | — | RFC 5545 `UID` or deterministic FNV-1a fallback ID |
| `title` | `TEXT` | `NOT NULL` | — | Event summary |
| `description`, `location` | `TEXT` | Nullable | `NULL` | Event body & venue |
| `start_at`, `end_at` | `TEXT` | `NOT NULL` | — | ISO 8601 start/end timestamps |
| `timezone` | `TEXT` | `NOT NULL` | `'UTC'` | Resolved IANA timezone or `'Local'` |
| `all_day` | `INTEGER` | `NOT NULL` | `0` | `1` = all-day event |
| `city_id` | `INTEGER` | Nullable, `FK -> cities(id) ON DELETE SET NULL` | `NULL` | Associated city for weather risk evaluation |
| `data_source` | `TEXT` | `NOT NULL` | `'calendar_service'` | **Provenance:** `'calendar_service'` / `'calendar_ics'` / `'calendar_outlook'` / `'calendar_google'` |
| `created_at`, `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_calendar_events_source_uid` (**UNIQUE**): `(source_id, external_uid)`
- `idx_calendar_events_time`: `(start_at ASC, end_at ASC)`

---

#### 4.17 `calendar_weather_links`
1:1 weather risk assessment linked to each calendar event.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `event_id` | `INTEGER` | `NOT NULL UNIQUE`, `FK -> calendar_events(id) ON DELETE CASCADE` | — | Linked calendar event |
| `city_id` | `INTEGER` | Nullable, `FK -> cities(id) ON DELETE SET NULL` | `NULL` | City whose forecast was evaluated |
| `risk_level` | `TEXT` | `NOT NULL` | `'low'` | `'low'` \| `'medium'` \| `'high'` \| `'unknown'` |
| `summary` | `TEXT` | `NOT NULL` | — | Grounded risk explanation and guidance |
| `temp_expected`, `precip_probability`, `wind_speed` | `REAL` | Nullable | `NULL` | Expected metrics at event time |
| `weather_code` | `INTEGER` | Nullable | `NULL` | WMO code |
| `data_source` | `TEXT` | `NOT NULL` | `'open_meteo_forecast'` | **Provenance:** forecast source |
| `evaluated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

---

#### 4.18 `ai_contexts`
Auditable Schema v2.0 weather context snapshots captured for AI Copilot requests.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Row ID |
| `conversation_id` | `INTEGER` | Nullable, `FK -> ai_conversations(id) ON DELETE SET NULL` | `NULL` | Associated conversation |
| `city_id` | `INTEGER` | Nullable, `FK -> cities(id) ON DELETE SET NULL` | `NULL` | Associated city |
| `context_type` | `TEXT` | `NOT NULL` | `'copilot_snapshot'` | Snapshot classification |
| `schema_version` | `TEXT` | `NOT NULL` | `'2.0'` | Context JSON schema version |
| `context_json` | `TEXT` | `NOT NULL` | — | Serialized grounded weather context |
| `data_source` | `TEXT` | `NOT NULL` | `'ai_copilot'` | **Provenance:** Copilot subsystem tag |
| `created_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_ai_contexts_conv` on `(conversation_id, created_at DESC)`.

---

#### 4.19 `ai_action_logs`
Execution latency, mode (`ai_api` vs `local_rule_engine`), and fallback audit trail for AI Copilot and Automation AI summaries.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Log ID |
| `conversation_id` | `INTEGER` | Nullable, `FK -> ai_conversations(id) ON DELETE SET NULL` | `NULL` | Associated conversation |
| `city_id` | `INTEGER` | Nullable, `FK -> cities(id) ON DELETE SET NULL` | `NULL` | Associated city |
| `intent` | `TEXT` | `NOT NULL` | — | Recognized intent (e.g., `summary`, `rain_risk`, `automation_summary`) |
| `mode` | `TEXT` | `NOT NULL` | — | `'ai_api'` or `'local_rule_engine'` |
| `status` | `TEXT` | `NOT NULL` | — | `'success'` \| `'fallback'` \| `'error'` |
| `latency_ms` | `INTEGER` | `NOT NULL` | `0` | End-to-end execution latency in milliseconds |
| `summary` | `TEXT` | `NOT NULL` | — | Secret-free execution summary |
| `data_source` | `TEXT` | `NOT NULL` | `'ai_copilot'` | **Provenance:** Copilot audit tag |
| `created_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_ai_action_logs_created` on `(created_at DESC)`.

---

#### 4.20 `forecast_runs`
Archived daily numerical forecasts stored during normal operation so Weather can verify past predictions objectively and render Time Machine forecast history.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Run row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `model_name` | `TEXT` | `NOT NULL` | — | Model identifier (e.g., `open_meteo_forecast`, `ecmwf_ifs025`) |
| `run_time` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 issuance/capture timestamp |
| `target_date` | `TEXT` | `NOT NULL` | — | Predicted calendar date (`YYYY-MM-DD`) |
| `predicted_temp_max`, `predicted_temp_min`, `predicted_precip_sum`, `predicted_precip_prob`, `predicted_wind_max` | `REAL` | Nullable | `NULL` | Forecasted daily metrics |
| `payload_json` | `TEXT` | Nullable | `NULL` | Optional raw daily forecast snippet |
| `data_source` | `TEXT` | `NOT NULL` | `'open_meteo_forecast'` | **Provenance:** forecast source |
| `created_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_forecast_runs_unique` (**UNIQUE**): `(city_id, model_name, run_time, target_date)`
- `idx_forecast_runs_city_target`: `(city_id, target_date DESC)`

---

#### 4.21 `forecast_verifications`
Objective Mean Absolute Error (MAE) verification records aligning archived `forecast_runs` against subsequent reanalysis/observed weather.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Verification row ID |
| `city_id` | `INTEGER` | `NOT NULL`, `FK -> cities(id) ON DELETE CASCADE` | — | Associated city |
| `model_name` | `TEXT` | `NOT NULL` | — | Verified forecast model |
| `target_date` | `TEXT` | `NOT NULL` | — | Verified calendar date (`YYYY-MM-DD`) |
| `lead_days` | `INTEGER` | `NOT NULL` | `1` | Lead time in days (`target_date - run_date`) |
| `predicted_temp_max`, `observed_temp_max`, `temp_max_abs_error` | `REAL` | Nullable | `NULL` | High-temp prediction, observation, and absolute error (°C) |
| `predicted_temp_min`, `observed_temp_min`, `temp_min_abs_error` | `REAL` | Nullable | `NULL` | Low-temp prediction, observation, and absolute error (°C) |
| `predicted_precip_sum`, `observed_precip_sum`, `precip_abs_error` | `REAL` | Nullable | `NULL` | Daily precipitation prediction, observation, and absolute error (mm) |
| `observation_source` | `TEXT` | `NOT NULL` | — | **Provenance:** verification baseline (`open_meteo_historical_reanalysis`) |
| `verified_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_forecast_verifications_unique` (**UNIQUE**): `(city_id, model_name, target_date, lead_days)`
- `idx_forecast_verifications_city`: `(city_id, verified_at DESC)`

---

#### 4.22 `data_source_status`
Real-time health, measured HTTP latency, model version, and archive lag telemetry across all upstream data sources.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `source_id` | `TEXT` | `PRIMARY KEY` | — | Source key (e.g., `open_meteo_forecast`, `open_meteo_multi_model`, `open_meteo_ensemble`, `open_meteo_archive`, `alerts_cma`, `alerts_nws`, `alerts_meteoalarm`, `alerts_jma`) |
| `display_name` | `TEXT` | `NOT NULL` | — | Human-readable display label |
| `model_version` | `TEXT` | `NOT NULL` | `'unknown'` | Explicit model/feed version string |
| `status` | `TEXT` | `NOT NULL` | `'unknown'` | `'healthy'` \| `'degraded'` \| `'offline'` \| `'mock'` \| `'unknown'` |
| `last_success_at`, `last_attempt_at` | `TEXT` | Nullable | `NULL` | Timestamps (`last_success_at` preserved across transient degraded probes) |
| `latency_ms` | `INTEGER` | Nullable | `NULL` | Measured HTTP round-trip latency (ms) |
| `data_delay_seconds` | `INTEGER` | Nullable | `NULL` | Known upstream feed/archive lag in seconds |
| `last_error` | `TEXT` | Nullable | `NULL` | Sanitized last failure message |
| `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

---

### Part C — v2.0.0 Intelligent Desktop Environment Schema (`003_v200_environment.sql`, 7 Tables)

#### 4.23 `wallpaper_profiles`
Built-in (3) procedural weather wallpaper profiles and user-configured non-destructive custom image profiles.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Profile ID |
| `name` | `TEXT` | `NOT NULL` | — | Display name |
| `mode` | `TEXT` | `NOT NULL` | `'procedural_weather'` | `'procedural_weather'` \| `'custom_image'` |
| `weather_scene` | `TEXT` | `NOT NULL` | `'any'` | `'any'` \| `'clear'` \| `'partly-cloudy'` \| `'cloudy'` \| `'fog'` \| `'rain'` \| `'snow'` \| `'thunderstorm'` \| `'sunrise'` \| `'sunset'` \| `'night'` |
| `image_path` | `TEXT` | Nullable | `NULL` | Original user image path for `custom_image` (read-only reference, never modified) |
| `fit_mode` | `TEXT` | `NOT NULL` | `'fill'` | `'fill'` \| `'fit'` \| `'stretch'` \| `'center'` |
| `enabled`, `is_builtin` | `INTEGER` | `NOT NULL` | `1` / `0` | Enable flag & built-in delete protection |
| `data_source` | `TEXT` | `NOT NULL` | `'wallpaper_manager'` | **Provenance:** wallpaper subsystem tag |
| `created_at`, `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_wallpaper_profiles_scene` on `(weather_scene, enabled)`.

---

#### 4.24 `automation_rules`
Versioned Schema v2.0 weather automation rules (`Trigger → Condition → Action`) validated against the 5-action security allowlist.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Rule ID |
| `name`, `description` | `TEXT` | `NOT NULL` | `''` (desc) | Rule display title and notes |
| `schema_version` | `TEXT` | `NOT NULL` | `'2.0'` | Rule JSON schema version |
| `rule_version` | `INTEGER` | `NOT NULL` | `1` | Monotonically increments on every update |
| `enabled` | `INTEGER` | `NOT NULL` | `1` | Active toggle (2 seeded templates start at `0`) |
| `trigger_json` | `TEXT` | `NOT NULL` | — | Serialized `AutomationTrigger` |
| `conditions_json` | `TEXT` | `NOT NULL` | `'[]'` | Serialized `AutomationCondition[]` |
| `actions_json` | `TEXT` | `NOT NULL` | — | Serialized `AutomationAction[]` (allowlisted only) |
| `cooldown_minutes` | `INTEGER` | `NOT NULL` | `60` | Minimum dedup cooldown window |
| `max_retries` | `INTEGER` | `NOT NULL` | `1` | Bounded retries (`0..=5`) |
| `last_triggered_at` | `TEXT` | Nullable | `NULL` | Last real successful trigger UTC ISO 8601 |
| `data_source` | `TEXT` | `NOT NULL` | `'automation_engine'` | **Provenance:** automation subsystem tag |
| `created_at`, `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_automation_rules_enabled` on `(enabled, updated_at DESC)`.

---

#### 4.25 `automation_executions`
Complete audit log for live and dry-run (`is_test = 1`) automation rule executions, dedup cooldown checks, and retry outcomes.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Execution ID |
| `rule_id` | `INTEGER` | `NOT NULL`, `FK -> automation_rules(id) ON DELETE CASCADE` | — | Executed rule |
| `rule_version` | `INTEGER` | `NOT NULL` | `1` | Rule version snapshot at execution time |
| `city_id` | `INTEGER` | Nullable, `FK -> cities(id) ON DELETE SET NULL` | `NULL` | Evaluated city |
| `event_id` | `TEXT` | Nullable | `NULL` | Causing `WeatherEvent.eventId` |
| `dedup_key` | `TEXT` | `NOT NULL` | — | Deterministic key (`rule:{id}:v{ver}:city:{cid}:trigger:{kind}`) |
| `is_test` | `INTEGER` | `NOT NULL` | `0` | `1` = manual dry-run test (bypasses & does not set cooldown) |
| `attempt` | `INTEGER` | `NOT NULL` | `1` | Highest attempt number executed |
| `status` | `TEXT` | `NOT NULL` | — | `'success'` \| `'skipped_cooldown'` \| `'failed'` \| `'retried_success'` |
| `trigger_summary` | `TEXT` | `NOT NULL` | — | Grounded human-readable trigger evaluation summary |
| `actions_executed_json` | `TEXT` | `NOT NULL` | `'[]'` | JSON array of executed allowlisted action summaries |
| `error_message` | `TEXT` | Nullable | `NULL` | Error or security rejection message |
| `executed_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:**
- `idx_automation_exec_rule_time`: `(rule_id, executed_at DESC)`
- `idx_automation_exec_dedup`: `(dedup_key, executed_at DESC)`

---

#### 4.26 `travel_plans`
Top-level multi-destination travel itineraries.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Plan ID |
| `title`, `notes` | `TEXT` | `NOT NULL` | `''` (notes) | Plan title and notes |
| `start_date`, `end_date` | `TEXT` | `NOT NULL` | — | Overall trip range (`YYYY-MM-DD`) |
| `status` | `TEXT` | `NOT NULL` | `'planning'` | `'planning'` \| `'active'` \| `'completed'` |
| `data_source` | `TEXT` | `NOT NULL` | `'travel_planner'` | **Provenance:** travel planner tag |
| `created_at`, `updated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_travel_plans_dates` on `(start_date ASC, end_date ASC)`.

---

#### 4.27 `travel_destinations`
Ordered city stops belonging to a travel plan (single-stop window capped at 31 inclusive days).

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Destination ID |
| `plan_id` | `INTEGER` | `NOT NULL`, `FK -> travel_plans(id) ON DELETE CASCADE` | — | Parent travel plan |
| `city_name`, `country`, `admin1` | `TEXT` | `NOT NULL` | `''` (country/admin1) | Location display metadata |
| `latitude`, `longitude` | `REAL` | `NOT NULL` | — | WGS84 coordinates (rendered on MapLibre route map) |
| `timezone` | `TEXT` | `NOT NULL` | `'auto'` | Destination IANA timezone |
| `arrival_date`, `departure_date` | `TEXT` | `NOT NULL` | — | Stay dates (`YYYY-MM-DD`) |
| `sort_order` | `INTEGER` | `NOT NULL` | `0` | Stop sequence order |
| `notes` | `TEXT` | `NOT NULL` | `''` | Optional stop notes |
| `created_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

**Indexes:** `idx_travel_dest_plan` on `(plan_id, sort_order ASC, arrival_date ASC)`.

---

#### 4.28 `travel_weather_snapshots`
1:1 grounded weather suitability evaluation for each travel destination, strictly recording whether data comes from 16-day live forecast or 3-year historical climate averages.

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | — | Snapshot ID |
| `destination_id` | `INTEGER` | `NOT NULL UNIQUE`, `FK -> travel_destinations(id) ON DELETE CASCADE` | — | Linked stop |
| `data_source` | `TEXT` | `NOT NULL` | — | **Provenance:** `'open_meteo_forecast_16d'` or `'historical_climate_statistical_reference'` |
| `is_climate_estimate` | `INTEGER` | `NOT NULL` | `0` | `0` = live 16d forecast, `1` = 3-year historical climate statistical average |
| `weather_score` | `INTEGER` | `NOT NULL` | `70` | Deterministic `0..100` suitability score |
| `avg_temp_max`, `avg_temp_min`, `total_precip_mm`, `max_wind_kmh` | `REAL` | Nullable | `NULL` | Aggregated stop weather metrics |
| `rainy_days` | `INTEGER` | `NOT NULL` | `0` | Count of rainy/precip days |
| `summary` | `TEXT` | `NOT NULL` | — | Grounded trip weather summary |
| `packing_json`, `activities_json`, `daily_json` | `TEXT` | `NOT NULL` | `'[]'` | Serialized checklists and daily previews |
| `disclaimer` | `TEXT` | Nullable | `NULL` | Mandatory climate-estimate disclaimer when beyond 16 days |
| `evaluated_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 |

---

#### 4.29 `weather_events_log`
Rolling audit trail of the central **Weather Event Bus** (automatically pruned to the most recent **500 rows** on insert).

| Column | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `event_id` | `TEXT` | `PRIMARY KEY` | — | UUID v4 unique event identifier |
| `event_type` | `TEXT` | `NOT NULL` | — | `WeatherUpdated`, `AlertTriggered`, `ThemeChanged`, `WallpaperChanged`, `CalendarSynced`, `AutomationTriggered` |
| `city_id` | `INTEGER` | Nullable | `NULL` | Associated city ID (no hard FK so historical audit logs survive city deletion) |
| `occurred_at` | `TEXT` | `NOT NULL` | — | UTC ISO 8601 timestamp |
| `source` | `TEXT` | `NOT NULL` | — | **Provenance:** publishing service or provider |
| `payload_json` | `TEXT` | `NOT NULL` | — | Serialized event payload JSON |
| `schema_version` | `TEXT` | `NOT NULL` | `'2.0'` | Event envelope schema version |

**Indexes:** `idx_weather_events_time` on `(occurred_at DESC)`.

---

## 5. Multi-Source Provenance Separation

Weather v2.0.0 strictly preserves data provenance across every historical, forecasting, travel, and testing table — never blending gridded model reanalysis, archived forecasts, local runtime captures, or mock fixtures:

| Domain | Source Table / Column | Provenance Values | Scientific Honesty Guarantee |
| :--- | :--- | :--- | :--- |
| **Time Machine (3-Source Timeline)** | `weather_history` + `forecast_runs` + `weather_records` → `timeline_snapshots.source_kind` | `historical_reanalysis` vs `historical_forecast` vs `local_record` | Returned in three separate arrays (`reanalysisSnapshots`, `forecastArchiveSnapshots`, `localRecordSnapshots`) with `provenanceNotice`. |
| **Forecast Confidence Verification** | `forecast_verifications.observation_source` | `open_meteo_historical_reanalysis` | Explicitly notes ERA5 reanalysis lag (~5 days) and displays raw MAE instead of fabricated percentages. |
| **Travel Planner 16-Day Horizon** | `travel_weather_snapshots.data_source` & `is_climate_estimate` | `open_meteo_forecast_16d` (`0`) vs `historical_climate_statistical_reference` (`1`) | Trips beyond `today + 15d` never fabricate daily forecasts; they aggregate 3 years of same-calendar Archive data with an explicit `disclaimer`. |
| **Regional Weather Alerts** | `weather_alerts.provider` | `cma`, `nws`, `meteoalarm`, `jma` | Tracks exact issuing authority; unsupported regions return `supported = false`. |
| **Isolated Test Mock Data** | `data_source_status.status` / `WeatherBundle.dataSource` | `mock` / `mock_weather_provider_test_only` | `MockWeatherProvider` is strictly excluded from production runtime and forcibly tagged with `[MOCK 测试数据]`. |

---

## 6. Online Backup & Integrity-Verified Restore

- **Online Backup (`backup_database`):** Uses `rusqlite::backup::Backup` (`sqlite3_backup_*`) to produce a WAL-consistent single-file `.db` snapshot containing all 29 tables without stopping background refreshes, then runs an optional `PRAGMA wal_checkpoint(TRUNCATE)` on the destination file.
- **Integrity-Verified Restore (`restore_database`):** Opens `sourcePath` read-only, validates `PRAGMA integrity_check == "ok"` and required core tables (`cities`, `user_settings`), streams pages atomically into the live connection via `Backup`, re-enforces WAL/foreign-key pragmas, automatically executes pending migrations (`001 → 002 → 003`) + idempotent v2 seeding, and returns refreshed `DatabaseInfo`.
- **Credential Isolation:** Because AI API keys reside exclusively in Windows Credential Manager rather than SQLite, `.db` backup files never contain secret keys.
