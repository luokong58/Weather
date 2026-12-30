# Changelog

All notable changes to **Weather** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [2.0.0] - 2026-12-29

Major release transforming Weather into the **Intelligent Weather Desktop Environment** for Windows 10/11 — adding a security-allowlisted Weather Automation Engine, native Win32 Dynamic Wallpaper Manager, read-only external calendar connectors, multi-destination Weather Travel Planner, global 4-region official weather alerts (**CMA/NMC**, **NWS**, **MeteoAlarm**, **JMA**), an 8-section desktop workspace, and SQLite Schema `v3` (`29` tables, `73` typed Tauri IPC commands) with 100% lossless in-place upgrade from `v1.0.0` and `v1.5.0`.

### Added

#### Global 4-Region Official Weather Alerts (`CMA/NMC` + `NWS` + `MeteoAlarm` + `JMA`)
- **Multi-Region `AlertProviderRegistry`:** Expanded the `WeatherAlertProvider` trait registry beyond US NWS to integrate live official weather warning feeds across four major regions:
  - **China (`CMA / NMC`):** China Meteorological Administration / National Meteorological Center real-time warnings with 4-tier color severity normalization (Blue → `Minor`, Yellow → `Moderate`, Orange → `Severe`, Red → `Extreme`).
  - **United States (`NWS`):** National Weather Service (`api.weather.gov`) CAP GeoJSON active warnings for US states, DC, and territories.
  - **Europe (`MeteoAlarm`):** EUMETNET MeteoAlarm official CAP / Atom warning feeds covering 30+ European countries.
  - **Japan (`JMA`):** Japan Meteorological Agency Bosai JSON warnings and advisories (`特別警報` / `警報` / `注意報`) normalized to CAP severity levels.
- **Honest Coverage Boundaries & Deduplication:** Cities outside the four integrated authorities continue to report `supported: false` with a clear regional notice rather than fabricating alerts; all providers share `alert_uid` SQLite deduplication, `active` → `resolved` archiving, `AlertTriggered` Event Bus publication, and one-time Windows toast notifications.

#### Weather Automation Engine (`services/automation_engine.rs`)
- **Visual Node Editor & Rule Schema v2.0:** Build `Trigger → Condition → Action` desktop weather workflows with 7 trigger types (`temperature`, `precipitation_probability`, `wind_speed`, `weather_alert`, `air_quality`, `sunrise_sunset`, `schedule`), 7 operators (`gt`, `gte`, `lt`, `lte`, `eq`, `contains`, `any`), and 5 compoundable condition types (`time_window` including overnight wrap-around, `city`, `weather_state`, `temperature_range`, `compound` with `AND`/`OR` logic).
- **Strict 5-Action Security Allowlist (Zero Shell/PowerShell Execution):** Enforced across frontend UI, service validation, SQLite persistence, and runtime execution — permitting ONLY `windows_notification`, `switch_ambient_theme`, `expand_widget`, `play_alert_sound` (native Win32 `MessageBeep`), and `generate_ai_summary`. Any arbitrary Shell, PowerShell, CMD, or script execution action is hard-rejected.
- **Reliability, Versioning & Audit Logs:** Auto-incrementing `rule_version`, deterministic `dedup_key` cooldown suppression (`skipped_cooldown`), bounded `0..=5` retries (`retried_success`), dry-run manual testing (`test_automation_rule`), full audit logging in `automation_executions`, and 2 disabled-by-default starter rule templates.

#### Native Dynamic Wallpaper Manager (`services/wallpaper_manager.rs`)
- **Native Win32 `SystemParametersInfoW` Engine (No `WorkerW` Injection):** Safely reads and applies Windows desktop wallpapers via `SPI_GETDESKWALLPAPER` / `SPI_SETDESKWALLPAPER` with an event-driven, zero-resident-loop procedural PNG renderer (`1920×1080` normal / `1280×720` low-power, atomic temp-file rename under `<db_dir>/wallpapers/`).
- **Built-In Profiles & Non-Destructive Custom Images:** Ships with 3 built-in procedural profiles (Clear Sky, Rain/Snow, Aurora Night) and supports `custom_image` profiles that reference user files directly without ever modifying or overwriting originals.
- **Lifecycle Safety & Restore-on-Exit:** Captures `original_wallpaper_path` strictly once on first activation, supports pause/queue/resume (`pending_scene`), tracks multi-monitor count, and automatically restores the user's original desktop wallpaper on one-click restore, `quit_app`, `RunEvent::Exit`, or `Drop` (`restore_on_exit` enabled by default).

#### External Read-Only Calendar Connectors (`services/calendar_service.rs`)
- **Zero-Write Read-Only Subscriptions:** Supports standard HTTPS `.ics` URLs, Microsoft Outlook published read-only `.ics` links, and Google Calendar private read-only `.ics` addresses, enforcing `access_scope = "read_only"`, 10 MiB payload protection, and 12-second request timeouts.
- **One-Click Revoke & Clean Deletion:** `revoke_calendar_source` atomically marks a source `revoked`, wipes its stored `source_url`, and blocks any further sync before network I/O; `delete_calendar_source` cascades removal of synced events and weather risk links.

#### Weather Travel Planner (`services/travel_planner.rs`)
- **Multi-Destination Itineraries & MapLibre Route Map:** Manage multiple travel plans and ordered city stops (capped at 31 days per stop) with interactive MapLibre GL JS route lines, numbered score pins, and auto-fit bounds.
- **0–100 Suitability Score & Grounded Checklists:** Deterministic weather scoring across temperature comfort, precipitation/rainy-day ratio, and peak wind speed, paired with metric-cited packing lists and indoor/outdoor activity recommendations.
- **Honest 16-Day Forecast Horizon Policy:** Automatically uses Open-Meteo 16-day live forecasts for trips within `today..=today+15d`, and concurrently aggregates 3 years of same-calendar-window Open-Meteo Historical Archive reanalysis statistics beyond 16 days (with leap-year Feb 29 handling, `isClimateEstimate = true`, and mandatory disclaimer).

#### v2.0.0 Desktop Shell, Persistence & Testing Infrastructure
- **8-Section Primary Navigation (`DetailShell.tsx`):** Reorganized the full Weather Center into `Weather Home` (preserving all 5 v1.0.0 core tabs: `Overview`, `Forecast`, `Radar`, `Alerts`, `Cities`), `Desktop Ambient`, `Intelligence` (`Lifestyle` + `Confidence`), `Time Machine`, `Automation`, `Calendar`, `Travel Planner`, and `Settings`, paired with a global `Ctrl+K` docked **AI Copilot Sidebar** and optional full-screen chat toggle.
- **SQLite Migration `003_v200_environment.sql` (Schema `v3`, 29 Tables Total):** Added `wallpaper_profiles`, `automation_rules`, `automation_executions`, `travel_plans`, `travel_destinations`, `travel_weather_snapshots`, and `weather_events_log` while preserving 100% of `v1.0.0` and `v1.5.0` user data.
- **Isolated `MockWeatherProvider` (`providers/mock.rs`):** Deterministic offline/failure test provider strictly excluded from production `AppState` and forcibly tagged `mock_weather_provider_test_only` with `[MOCK 测试数据]` warning banners.
- **Complete 16-Document Engineering & Product Suite:** Added `PRD.md`, `PROJECT_AUDIT.md`, `ROADMAP.md`, `AUTOMATION.md`, `AI_COPILOT.md`, `CALENDAR.md`, `WEATHER_CONFIDENCE.md`, and `TRAVEL_PLANNER.md`, and updated all 7 core project docs to v2.0.0.
- **Distribution Artifacts:** Upgraded Windows build targets to `Weather_2.0.0_x64-setup.exe` and `Weather_2.0.0_portable.exe` (`package.json`, `Cargo.toml`, `tauri.conf.json` aligned at `2.0.0`).

### Changed
- **Total IPC Surface:** Expanded from 36 commands (`weatherIpc`) to **73 typed Tauri IPC commands** (`36` preserved v1.0.0 commands in `src/services/ipc.ts` + `37` new v1.5.0/v2.0.0 commands in `src/services/ipcV2.ts`).
- **Windows Crate Features (`Cargo.toml`):** Added `Win32_Foundation`, `Win32_UI_WindowsAndMessaging`, and `Win32_System_Diagnostics_Debug` alongside `Devices_Geolocation`, plus `image 0.25` (PNG encoding), `chrono-tz 0.10`, and `uuid 1`.
- **Database Restore Compatibility:** `restore_database` now re-runs migrations `001 → 002 → 003` and idempotent v2 seeding automatically so restoring a `v1.0.0` `.db` backup upgrades smoothly to Schema `v3`.

---

## [1.5.0] - 2026-12-29

Intelligence Upgrade release introducing the central **Weather Event Bus**, six-dimension **Weather Lifestyle Engine**, docked **AI Copilot Workspace**, three-source **Weather Time Machine & Annual Wrapped**, **Weather Calendar Core**, scientifically honest **Weather Confidence Center**, and **Weather Ambient** solar/weather theme engine via incremental SQLite Migration `002_v150_intelligence.sql` (`+12` tables, cumulative `22` tables).

### Added

#### Central Weather Event Bus (`services/event_bus.rs`)
- **Unified `WeatherEvent` Schema v2.0:** Process-local `tokio::sync::broadcast` event bus with 30-second sliding-window deduplication (`dedup_cache`), 120-entry in-memory ring buffer, and Tauri `weather-event` relay decoupling weather refreshes, alerts, ambient themes, calendar syncs, and downstream automation.

#### Weather Ambient Theme System (`services/weather_ambient.rs`)
- **6 Built-In Weather & Solar Themes (`desktop_themes`):** Clear Sky Blue, Sunrise Gold, Sunset Amber, Night Indigo, Rain Slate, and Snow Frost.
- **±45-Minute Solar Phase Auto-Switching:** Evaluates city-local wall-clock time against daily sunrise/sunset times (`sunrise` / `day` / `sunset` / `night`), gives precipitation scenes visual precedence, outputs human-readable `resolvedReason`, and scales animation intensity to `low` under `lowPowerMode`.

#### Weather Lifestyle Engine (`services/lifestyle_engine.rs`)
- **6 Grounded Dimensions (`lifestyle_recommendations`):** Deterministic 0–100 scoring and actionable tips for **Clothing**, **Exercise**, **Commute**, **Laundry**, **Photography**, and **Outdoor**, each backed by traceable `WeatherEvidence[]` readings from live weather, hourly/daily forecasts, AQI, UV, visibility, and sunrise/sunset.
- **Optional BYOK AI Narrative with Local Fallback:** Enriches all 6 cards with concise grounded Chinese explanations via configured OpenAI-compatible models, falling back seamlessly to deterministic evidence-based local narratives when no key is configured or the endpoint fails.

#### AI Copilot Independent Sidebar Workspace (`services/ai_copilot.rs`)
- **Zero-Token Proactive Weather Insights:** Local deterministic briefing generator (`get_copilot_briefing`) surfacing prioritized `warning` / `advisory` / `info` cards for active official alerts, ≥ 50% next-12h rain risk, ≥ 10°C diurnal swing, freezing/heat extremes, elevated AQI/UV, high-risk calendar events, and low lifestyle scores — each with one-click follow-up prompts.
- **Context Snapshot & Execution Auditing (`ai_contexts`, `ai_action_logs`):** Persists Schema v2.0 weather context snapshots and mode/status/latency logs (`ai_api` vs `local_rule_engine`) for every Copilot interaction.

#### Weather Time Machine & Annual Weather Wrapped (`services/time_machine.rs`)
- **Strict 3-Source Provenance Timeline (`timeline_snapshots`):** Separates `historical_reanalysis` (Open-Meteo Archive / ERA5), `historical_forecast` (local SQLite `forecast_runs` archives), and `local_record` (daily-aggregated local `weather_records`) without blending.
- **Annual Weather Report & Wrapped Poster Export (`annual_weather_reports`):** Analyzes full years from 1940 to `today - 5 days`, computes monthly climate stats and yearly extremes, classifies 5 weather personas (`冰雪守望者`, `细雨漫步者`, `阳光收藏家`, `四季鲜明之城`, `四季均衡之城`), and exports high-resolution `900×1120` PNG posters (`WeatherWrappedPoster.tsx`) with mandatory reanalysis provenance badges.

#### Weather Calendar Core (`services/calendar_service.rs`)
- **Month / Week / Day Weather Calendar (`calendar_sources`, `calendar_events`, `calendar_weather_links`):** Local calendar event management plus a fault-tolerant **RFC 5545 ICS parser** supporting folded lines, UTC / IANA / Outlook Windows timezone mappings, RFC 5545 §3.3.5 DST transitions, `VALUE=DATE` all-day events, `DURATION`, deterministic FNV-1a UID fallback, and per-event warning isolation.
- **4-Level Weather Risk Linking:** Automatically evaluates events against 48h hourly or 16d daily forecasts (`high` / `medium` / `low`), honestly marking dates beyond the 16-day forecast horizon as `unknown`.

#### Weather Confidence Center (`services/confidence_engine.rs`)
- **Open-Meteo Multi-Model Comparison:** Parallel 3-day hourly comparison across **ECMWF IFS 0.25° (`ecmwf_ifs025`)**, **NOAA GFS Seamless (`gfs_seamless`)**, and **DWD ICON Seamless (`icon_seamless`)** with per-hour temperature spread and qualitative agreement labels (explicitly distinguishing model agreement from forecast accuracy).
- **40-Member Ensemble Spread Analysis:** Live Open-Meteo Ensemble API (`icon_seamless`) parsing computing exact sorted `P10 / P50 / P90` quantile bands and sample standard deviation (`stdDevTemp`).
- **Data Source Health & Historical MAE Verification (`data_source_status`, `forecast_runs`, `forecast_verifications`):** Tracks live HTTP latency, status (`healthy` / `degraded` / `offline` / `mock`), and data lag across upstream feeds, and verifies archived forecast runs against subsequent reanalysis observations to compute real Mean Absolute Error (MAE) — with zero fabricated confidence percentages.

---

## [1.0.0] - 2026-12-29

Initial production release of **Weather** — an Apple Weather–inspired dark glassmorphism Windows 10/11 desktop weather widget and Weather Center built with Tauri 2, Rust, React 19, TypeScript, Tailwind CSS, Recharts, MapLibre GL JS, and bundled SQLite.

### Added

#### Desktop Widget, Windowing & Native Windows Integration
- **Three Seamless Window Modes:**
  - **Compact Desktop Widget (`compact`):** Frameless, translucent dark glassmorphism floating card with Small (`300×196`), Medium (`344×236`), and Large (`390×266`) presets.
  - **Expanded Quick Popover (`expanded`, `432×670`):** Instant glance at hourly/daily summaries, atmospheric metrics, and city switching without leaving the desktop.
  - **Full Weather Center (`detail`, `1040×730`):** Eight-tab desktop suite covering **Overview**, **Forecast**, **Radar**, **Alerts**, **History**, **AI Assistant**, **Cities**, and **Settings**.
- **Multi-Monitor & DPI-Aware Window Management:** Persists physical `(x, y)` coordinates and logical `(width, height)` bounds in SQLite, clamps safely within active monitor work areas (reserving taskbar space), supports always-on-top pinning, drag-to-move with position lock, opacity control, and defaults to top-right placement on first launch.
- **System Tray & OS Integration:** Native Windows tray icon with quick actions (show/hide, switch modes, refresh, quit), single-instance enforcement (`tauri-plugin-single-instance`), optional Windows login autostart (`tauri-plugin-autostart`), native desktop alert notifications (`tauri-plugin-notification`), and safe browser link opening (`tauri-plugin-opener`).
- **Dynamic Weather Scenes & Accessibility:** Day/night dynamic atmospheric gradients and subtle weather animations mapped across all WMO weather codes (Clear, Partly Cloudy, Cloudy, Fog, Rain, Snow, Thunderstorm), with `animationsEnabled`, `reduceMotion`, `prefers-reduced-motion`, `lowPowerMode`, and automatic pausing when unfocused or hidden.

#### Live Weather, Multi-City & Opt-In Geolocation
- **Open-Meteo Forecast & Air Quality Integration:** Full 15-field real-time current conditions, 48-hour hourly forecast charts (Recharts), 16-day daily forecast with temperature range bars, UV index, European/US AQI, PM2.5, PM10, CO, NO₂, O₃, wind speed/direction/gusts, pressure, visibility, humidity, and sunrise/sunset in each city's local timezone (`timezone=auto`).
- **Multi-City Management:** Fuzzy Chinese/English city search via Open-Meteo Geocoding API, coordinate deduplication at 4 decimal places (`ROUND(latitude, 4), ROUND(longitude, 4)`), drag-to-reorder priority, default city pinning, and unit switching (`°C`/`°F`, `km/h`/`m/s`/`mph`).
- **Opt-In Windows WinRT Geolocation:** Explicit user-triggered location detection via native `Windows::Devices::Geolocation::Geolocator` paired with BigDataCloud reverse geocoding. Never runs silently on startup.

#### Interactive Precipitation Radar
- **MapLibre GL JS v5 + RainViewer API:** Live dynamic parsing of RainViewer's manifest (`host` and `radar.past` frames), timeline scrubber with play/pause animation and opacity slider, strict `maxZoom = 7` compliance, required `Radar data © RainViewer` attribution, and honest free-tier notice (`hasNowcast = false`).
- **Resilient 3-Tier Dark Basemap Chain:** OpenFreeMap dark vector style → CARTO Dark Matter raster tiles fallback → offline procedural dark grid style so the radar view never crashes without internet access.

#### Severe Weather Alerts Center
- **Official NWS Alerts (`api.weather.gov`):** Live active alert polling for US states and territories with CAP severity/urgency/certainty badges, detailed safety instructions, active/resolved lifecycle tracking in SQLite, configurable minimum severity threshold, and deduplicated one-time Windows toast notifications.
- **Extensible Alert Provider Architecture:** Rust `WeatherAlertProvider` async trait ready for future regional integrations (CMA, MeteoAlarm, JMA) while displaying honest regional coverage notices for non-US cities.

#### Historical Weather & Local Runtime Snapshots
- **Dual-Source Historical Analysis:** Interactive date-range charts and tables combining Open-Meteo Historical Weather reanalysis (`weather_history`) with locally recorded runtime observation snapshots (`weather_records`), kept strictly separate with explicit provenance labels and reanalysis disclaimer.

#### BYOK AI Weather Assistant
- **OpenAI-Compatible Chat Completions:** Configurable `baseUrl`, `model`, and `temperature` supporting OpenAI, DeepSeek, OpenRouter, Ollama, and other OpenAI-compatible gateways, plus live connection/latency testing (`test_ai_connection`).
- **Structured Grounding & Anti-Hallucination Guardrails:** Automatically injects real current, forecast, AQI, alert, comparison, and historical weather JSON (`weather_context_json`) into system prompts with strict instructions never to invent measurements or alerts.
- **Zero-Config Local Rule Engine Fallback:** Automatically delivers actionable outfit, commute, outdoor, alert, and city-comparison guidance via a deterministic Rust rule engine whenever no API key is configured or the external endpoint is unavailable, transparently showing active mode and fallback reason.
- **Persistent Conversation Threads:** Multi-thread conversation history persisted in `ai_conversations` and `ai_messages`.

#### Local SQLite Storage, Backup & Packaging
- **SQLite Persistence (`weather.db`):** Bundled SQLite 3 (`rusqlite 0.32` with `bundled` and `backup` features), `WAL` mode, `foreign_keys = ON`, `busy_timeout = 5000`, versioned migrations (`001_init.sql` with 9 domain tables + `schema_migrations`), portable mode (`./WeatherData/weather.db`), and isolated test override (`WEATHER_DB_PATH`).
- **Online Backup & Integrity-Checked Restore:** Live WAL-safe snapshots via `rusqlite::backup::Backup`, pre-restore `PRAGMA integrity_check` verification, and non-destructive cache clearing (`clear_weather_cache`).
- **Windows Distribution & Test Suite:** NSIS per-user Windows installer (`SimpChinese` & `English`) and automated Rust (`cargo test`), Vitest, and Playwright test scaffolding.

### Architecture Highlights
- **Frontend:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS 3, Zustand 5, Framer Motion 12, Lucide icons, Recharts 2, and MapLibre GL JS 5.
- **Backend:** Tauri 2 + Rust 2021 (`tokio`, `reqwest 0.12` with `rustls-tls`, `rusqlite 0.32`, `chrono`/`chrono-tz`, `keyring 3`, `windows 0.58`, `async-trait`, `thiserror`, `tracing`).
- **Typed IPC Contract:** 36 camelCase-serialized Tauri IPC commands (`src/services/ipc.ts` ↔ `src-tauri/src/models/mod.rs`) with unified structured `AppErrorPayload { code, message }` error codes across 10 error categories.
- **Zero-Fake-Data Policy:** Every weather metric, radar frame, alert bulletin, and historical chart point reflects real external API payloads or locally captured runtime snapshots; offline and unsupported states degrade honestly with clear notices.

### Security & Privacy Safeguards
- **Windows Credential Manager for Secrets:** BYOK AI API keys are stored exclusively in Windows Credential Manager (`keyring` `windows-native`, service `com.weather.desktop`, account `ai_api_key`). Keys are never written to SQLite, `localStorage`, config files, or logs, and keyring error mapping strips raw secret bytes.
- **100% Parameterized SQL:** Every SQLite query uses bound parameters (`rusqlite`), preventing SQL injection across all user inputs.
- **Opt-In Geolocation Only:** Native WinRT geolocation is disabled by default (`autoLocationEnabled = false`) and honors Windows OS Location Privacy settings.
- **Scoped Tauri 2 Capabilities:** Window, autostart, notification, and opener permissions are explicitly constrained via `src-tauri/capabilities/default.json`; external links enforce `http://`/`https://` validation before invoking the OS opener.
- **Verified Database Restore:** `restore_database` validates SQLite readability, `PRAGMA integrity_check == "ok"`, and required schema tables before overwriting active data via Online Backup.

### Known External API Limitations
- **RainViewer Free Tier:** Provides historical radar frames only (`radar.past`, ~2 hours at 10-minute intervals); future nowcast/forecast frames are unavailable (`hasNowcast = false`), tile zoom is capped at `maxZoom = 7`, and visible attribution is required.
- **NWS Alerts Coverage (`api.weather.gov`):** Official severe weather alert coverage is limited to US states, DC, and US territories. Cities outside NWS jurisdiction display a clear regional coverage notice until additional `WeatherAlertProvider` implementations (e.g., CMA, MeteoAlarm, JMA) are integrated.
- **Open-Meteo Historical Weather API:** Supplies gridded meteorological reanalysis data (ERA5 / ERA5-Land / IFS) rather than individual ground-station sensor logs, and has an inherent **~5-day publication lag** before recent days enter the archive. Local runtime snapshots (`weather_records`) cover recent periods while the app is running.
- **Open-Meteo Free Tier:** Intended for non-commercial usage and subject to upstream fair-use rate limits (mitigated by SQLite TTL caching, stale-while-offline fallback, and request pacing).
- **Network-Dependent Map & Reverse Geocoding Services:** OpenFreeMap, CARTO basemap tiles, and BigDataCloud reverse geocoding require internet connectivity; offline mode falls back to cached weather bundles and the procedural offline dark map grid.
