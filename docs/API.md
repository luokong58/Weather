# Weather v2.0.0 — IPC, Event Bus & External Service API Reference (`API.md`)

> **Desktop Bridge:** Tauri 2 IPC (`@tauri-apps/api/core::invoke`) & Tauri Events (`@tauri-apps/api/event::listen`)  
> **Serialization Contract:** JSON with `#[serde(rename_all = "camelCase")]` (`src-tauri/src/models/{mod,v2}.rs` ↔ `src/types/{weather,v2}.ts`)  
> **Total Typed IPC Commands:** **73 commands** — `weatherIpc` (`src/services/ipc.ts`, **36** v1.0.0 commands) + `weatherV2Ipc` (`src/services/ipcV2.ts`, **37** v1.5.0/v2.0.0 commands)

---

## Runtime Guard & Unified Error Contract

All frontend IPC calls go through `callIpc<T>` (`src/services/ipc.ts`) or `callV2<T>` (`src/services/ipcV2.ts`).

- **Desktop Runtime Guard (`isTauriRuntime()`):** Verifies `"__TAURI_INTERNALS__" in window || "__TAURI__" in window`. Outside the Tauri shell, throws `TAURI_UNAVAILABLE: Command "<command>" requires Tauri desktop runtime.`.
- **Structured Error Payload (`AppErrorPayload`):** Every Rust command returns `AppResult<T>` (`Result<T, AppError>`). Errors serialize uniformly to `{ "code": string, "message": string }` (`src-tauri/src/error.rs`):

| Error Code | Rust Variant | Trigger Scenario |
| :--- | :--- | :--- |
| `DATABASE_ERROR` | `AppError::Database` | SQLite query, constraint, migration, or backup failure |
| `NETWORK_ERROR` | `AppError::Network` | HTTP transport timeout, DNS failure, or TLS error (`reqwest`) |
| `SERIALIZATION_ERROR` | `AppError::Serialization` | Upstream JSON/XML/ICS schema mismatch or parse error |
| `IO_ERROR` | `AppError::Io` | Filesystem read/write failure (backups, procedural wallpaper PNGs) |
| `KEYRING_ERROR` | `AppError::Keyring` | Windows Credential Manager error (never leaks raw secret bytes) |
| `LOCATION_ERROR` | `AppError::Location` | WinRT geolocation denied, disabled in Windows Privacy, or unavailable |
| `VALIDATION_ERROR` | `AppError::Validation` | Invalid arguments, disallowed automation action, non-`read_only` calendar scope, invalid ICS, or failed backup integrity check |
| `EXTERNAL_SERVICE_ERROR` | `AppError::ExternalService` | Non-2xx upstream status, Win32 API failure, or invalid external response |
| `NOT_FOUND` | `AppError::NotFound` | City, conversation, rule, profile, source, plan, or custom wallpaper file missing |
| `WINDOW_ERROR` | `AppError::Window` | Tauri window sizing, positioning, or topmost state failure |

---

## Section A: All 73 Tauri IPC Commands

### Part I — v1.0.0 Core Commands (`weatherIpc` in `src/services/ipc.ts`, Commands 1–36)

#### A.1 Settings & System (4 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `get_settings` | `weatherIpc.getSettings()` | — | `Promise<UserSettings>` | Loads persisted keys from `user_settings` merged with `UserSettings::default()`. |
| 2 | `update_settings` | `weatherIpc.updateSettings(settings)` | `{ settings: UserSettings }` | `Promise<UserSettings>` | Persists validated preferences while preserving authoritative window bounds. |
| 3 | `set_autostart` | `weatherIpc.setAutostart(enabled)` | `{ enabled: boolean }` | `Promise<boolean>` | Enables/disables Windows login autostart via `tauri-plugin-autostart`. |
| 4 | `get_autostart_status` | `weatherIpc.getAutostartStatus()` | — | `Promise<boolean>` | Queries current OS autostart registration status. |

#### A.2 Window & Tray (7 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 5 | `set_window_mode` | `weatherIpc.setWindowMode(mode, width?, height?)` | `{ mode: WindowMode, width?: number, height?: number }` | `Promise<void>` | Resizes window (`compact` / `expanded` `432×670` / `detail` `1040×730`) and clamps inside active monitor work area. |
| 6 | `set_always_on_top` | `weatherIpc.setAlwaysOnTop(alwaysOnTop)` | `{ alwaysOnTop: boolean }` | `Promise<void>` | Toggles native window topmost pin and persists state. |
| 7 | `set_position_locked` | `weatherIpc.setPositionLocked(locked)` | `{ locked: boolean }` | `Promise<void>` | Toggles drag-lock preventing accidental repositioning. |
| 8 | `save_window_bounds` | `weatherIpc.saveWindowBounds()` | — | `Promise<void>` | Persists current physical `(x, y)` and logical `(width, height)` bounds. |
| 9 | `restore_window_bounds` | `weatherIpc.restoreWindowBounds()` | — | `Promise<void>` | Restores saved size & multi-monitor-safe position (fallback: primary monitor top-right). |
| 10 | `hide_to_tray` | `weatherIpc.hideToTray()` | — | `Promise<void>` | Hides main window to system tray while emitting `window-visibility-changed: false`. |
| 11 | `quit_app` | `weatherIpc.quitApp()` | — | `Promise<void>` | Saves bounds, restores original desktop wallpaper if active (`restore_on_exit`), and exits cleanly. |

#### A.3 Cities & Geolocation (7 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 12 | `list_cities` | `weatherIpc.listCities()` | — | `Promise<City[]>` | Lists all saved cities ordered by `sort_order ASC, id ASC`. |
| 13 | `search_cities` | `weatherIpc.searchCities(query, language?)` | `{ query: string, language?: string }` | `Promise<CitySearchResult[]>` | Fuzzy zh/en city search via Open-Meteo Geocoding API. |
| 14 | `add_city` | `weatherIpc.addCity(input)` | `{ input: NewCityInput }` | `Promise<City>` | Inserts or deduplicates city at 4 decimal places `(ROUND(lat,4), ROUND(lon,4))`. |
| 15 | `delete_city` | `weatherIpc.deleteCity(cityId)` | `{ cityId: number }` | `Promise<void>` | Deletes city and cascades dependent cache, history, records, alerts, lifestyle, and confidence data. |
| 16 | `set_default_city` | `weatherIpc.setDefaultCity(cityId)` | `{ cityId: number }` | `Promise<City[]>` | Atomically switches default city and returns updated list. |
| 17 | `reorder_cities` | `weatherIpc.reorderCities(cityIds)` | `{ cityIds: number[] }` | `Promise<City[]>` | Transactionally persists custom `sort_order`. |
| 18 | `detect_current_location` | `weatherIpc.detectCurrentLocation()` | — | `Promise<AutoLocationResult>` | **Opt-in only.** Calls WinRT `Geolocator` + BigDataCloud reverse geocoding. |

#### A.4 Weather Forecast & Air Quality (2 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 19 | `get_weather_for_city` | `weatherIpc.getWeatherForCity(cityId, forceRefresh = false)` | `{ cityId: number, forceRefresh?: boolean }` | `Promise<WeatherBundle>` | Serves valid cache or fetches Open-Meteo Forecast + Air Quality, logs `weather_records` & `forecast_runs`, updates `data_source_status`, publishes `WeatherUpdated` on Event Bus, and falls back to stale cache (`isStale: true`) offline. |
| 20 | `refresh_all_cities_weather` | `weatherIpc.refreshAllCitiesWeather()` | — | `Promise<WeatherBundle[]>` | Refreshes all saved cities and publishes `WeatherUpdated` events per city. |

#### A.5 Radar (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 21 | `get_radar_manifest` | `weatherIpc.getRadarManifest(forceRefresh = false)` | `{ forceRefresh?: boolean }` | `Promise<RadarManifest>` | Fetches or serves cached RainViewer manifest (`host`, `pastFrames`, `maxZoom = 7`, `hasNowcast = false`). |

#### A.6 Weather Alerts (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 22 | `get_alerts_for_city` | `weatherIpc.getAlertsForCity(cityId, forceRefresh = false)` | `{ cityId: number, forceRefresh?: boolean }` | `Promise<WeatherAlertsResponse>` | Routes to matching official provider (`CMA/NMC`, `NWS`, `MeteoAlarm`, `JMA`) via `AlertProviderRegistry`, syncs `weather_alerts` (`active`/`resolved`), publishes `AlertTriggered` events, and sends deduplicated Windows notifications. |

#### A.7 Historical Weather & Local Records (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 23 | `get_historical_weather` | `weatherIpc.getHistoricalWeather(cityId, startDate, endDate, forceRefresh = false)` | `{ cityId: number, startDate: string, endDate: string, forceRefresh?: boolean }` | `Promise<HistoricalWeatherResponse>` | Returns strictly separated Open-Meteo reanalysis days (`weather_history`) and local runtime snapshots (`weather_records`). |

#### A.8 AI Assistant & Secure Credential Storage (8 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 24 | `get_ai_config` | `weatherIpc.getAiConfig()` | — | `Promise<AiConfig>` | Returns `{ baseUrl, model, hasApiKey, temperature }` (never returns raw key). |
| 25 | `save_ai_config` | `weatherIpc.saveAiConfig(input)` | `{ input: AiConfigInput }` | `Promise<AiConfig>` | Saves non-secret settings to SQLite; stores `apiKey` exclusively in Windows Credential Manager. |
| 26 | `clear_ai_api_key` | `weatherIpc.clearAiApiKey()` | — | `Promise<AiConfig>` | Removes API key from Windows Credential Manager (`hasApiKey: false`). |
| 27 | `test_ai_connection` | `weatherIpc.testAiConnection()` | — | `Promise<AiTestResult>` | Probes `{baseUrl}/chat/completions` and returns `{ ok, latencyMs, model, message }`. |
| 28 | `list_ai_conversations` | `weatherIpc.listAiConversations()` | — | `Promise<AiConversation[]>` | Lists saved threads ordered by `updated_at DESC`. |
| 29 | `get_ai_messages` | `weatherIpc.getAiMessages(conversationId)` | `{ conversationId: number }` | `Promise<AiMessage[]>` | Fetches thread messages in chronological order (`id ASC`). |
| 30 | `delete_ai_conversation` | `weatherIpc.deleteAiConversation(conversationId)` | `{ conversationId: number }` | `Promise<void>` | Deletes conversation and cascades child `ai_messages`. |
| 31 | `ask_ai_assistant` | `weatherIpc.askAiAssistant(request)` | `{ request: AiAskRequest }` | `Promise<AiAskResponse>` | Persists grounded context snapshot (`ai_contexts`), queries BYOK API or falls back to `local_rule_engine`, writes `ai_messages` & `ai_action_logs`. |

#### A.9 Database Management (4 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 32 | `get_database_info` | `weatherIpc.getDatabaseInfo()` | — | `Promise<DatabaseInfo>` | Returns active DB path, portable flag, size, row counts, and `schemaVersion` (`3`). |
| 33 | `backup_database` | `weatherIpc.backupDatabase(targetPath?)` | `{ targetPath?: string }` | `Promise<string>` | Produces a WAL-safe snapshot via `rusqlite::backup::Backup`. |
| 34 | `restore_database` | `weatherIpc.restoreDatabase(sourcePath)` | `{ sourcePath: string }` | `Promise<DatabaseInfo>` | Validates `PRAGMA integrity_check == "ok"`, restores online, re-runs migrations `001→003` + v2 seeding. |
| 35 | `clear_weather_cache` | `weatherIpc.clearWeatherCache()` | — | `Promise<number>` | Clears `weather_cache` and `radar_cache` without touching user data. |

#### A.10 External Link (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 36 | `open_external_url` | `weatherIpc.openExternalUrl(url)` | `{ url: string }` | `Promise<void>` | Validates `http://` or `https://` scheme and opens in default browser via `tauri-plugin-opener`. |

---

### Part II — v1.5.0 & v2.0.0 Intelligent Desktop Environment Commands (`weatherV2Ipc` in `src/services/ipcV2.ts`, Commands 37–73)

#### A.11 Event Bus Diagnostics (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 37 | `list_recent_events` | `weatherV2Ipc.listRecentEvents(limit = 40)` | `{ limit?: number }` | `Promise<WeatherEvent[]>` | Returns recent unified `WeatherEvent` entries from `weather_events_log` / memory ring (`limit` clamped `1..200`). |

#### A.12 Weather Ambient & Dynamic Wallpaper (10 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 38 | `get_ambient_state` | `weatherV2Ipc.getAmbientState(cityId?)` | `{ cityId?: number \| null }` | `Promise<AmbientState>` | Resolves current weather scene, ±45 min solar phase, active theme, and low-power animation intensity. |
| 39 | `set_active_theme` | `weatherV2Ipc.setActiveTheme(slug, autoThemeEnabled?)` | `{ slug: string, autoThemeEnabled?: boolean }` | `Promise<AmbientState>` | Manually activates a theme from `desktop_themes` and publishes `ThemeChanged`. |
| 40 | `set_auto_theme_enabled` | `weatherV2Ipc.setAutoThemeEnabled(enabled, cityId?)` | `{ enabled: boolean, cityId?: number \| null }` | `Promise<AmbientState>` | Toggles automatic weather/solar theme switching and publishes `ThemeChanged`. |
| 41 | `get_wallpaper_status` | `weatherV2Ipc.getWallpaperStatus()` | — | `Promise<WallpaperStatus>` | Returns live wallpaper manager state, original captured path, monitor count, strategy label, and all profiles. |
| 42 | `apply_dynamic_wallpaper` | `weatherV2Ipc.applyDynamicWallpaper(cityId?, profileId?)` | `{ cityId?: number \| null, profileId?: number \| null }` | `Promise<WallpaperStatus>` | Renders procedural PNG (or validates `custom_image` read-only path), captures original wallpaper once, applies via Win32 `SystemParametersInfoW`, and publishes `WallpaperChanged`. |
| 43 | `pause_dynamic_wallpaper` | `weatherV2Ipc.pauseDynamicWallpaper(paused)` | `{ paused: boolean }` | `Promise<WallpaperStatus>` | Pauses auto-switching (queuing weather updates into `pending_scene`) or resumes and applies queued scene. |
| 44 | `restore_original_wallpaper` | `weatherV2Ipc.restoreOriginalWallpaper()` | — | `Promise<WallpaperStatus>` | Immediately restores the user's original desktop wallpaper and marks dynamic wallpaper inactive. |
| 45 | `update_wallpaper_config` | `weatherV2Ipc.updateWallpaperConfig(patch)` | `{ patch: WallpaperConfigPatch }` | `Promise<WallpaperStatus>` | Updates & persists `autoSwitch`, `lowPower` (`1280×720`), and `restoreOnExit`. |
| 46 | `add_wallpaper_profile` | `weatherV2Ipc.addWallpaperProfile(input)` | `{ input: NewWallpaperProfileInput }` | `Promise<WallpaperProfile>` | Creates a new `procedural_weather` or non-destructive `custom_image` profile. |
| 47 | `delete_wallpaper_profile` | `weatherV2Ipc.deleteWallpaperProfile(profileId)` | `{ profileId: number }` | `Promise<void>` | Deletes a user-created wallpaper profile (built-in profiles are protected). |

#### A.13 Weather Lifestyle Engine (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 48 | `get_lifestyle_recommendations` | `weatherV2Ipc.getLifestyleRecommendations(cityId, withAiExplanation = false)` | `{ cityId: number, withAiExplanation?: boolean }` | `Promise<LifestyleBundle>` | Computes and upserts all 6 dimensions (`clothing`, `exercise`, `commute`, `laundry`, `photography`, `outdoor`) with `WeatherEvidence[]`; optionally enriches with BYOK AI or local rule narratives. |

#### A.14 AI Copilot Workspace (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 49 | `get_copilot_briefing` | `weatherV2Ipc.getCopilotBriefing(cityId)` | `{ cityId: number }` | `Promise<CopilotBriefing>` | Zero-token local briefing combining active alerts, live forecast, today's weather-linked calendar events, 6-dimension lifestyle scores, and recent `ai_action_logs`. |

#### A.15 Weather Time Machine & Annual Wrapped (2 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 50 | `get_time_machine_timeline` | `weatherV2Ipc.getTimeMachineTimeline(cityId, startDate, endDate)` | `{ cityId: number, startDate: string, endDate: string }` | `Promise<TimeMachineTimelineResponse>` | Fetches & returns strictly separated `reanalysisSnapshots`, `forecastArchiveSnapshots`, and `localRecordSnapshots` with `provenanceNotice`. |
| 51 | `get_annual_weather_report` | `weatherV2Ipc.getAnnualWeatherReport(cityId, year, forceRefresh = false)` | `{ cityId: number, year: number, forceRefresh?: boolean }` | `Promise<AnnualWeatherReport>` | Computes or loads cached annual climate statistics (`1940` to `today - 5d`), 12 monthly aggregates, weather persona, and `wrappedPoster` payload. |

#### A.16 Weather Calendar & Read-Only Connectors (9 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 52 | `list_calendar_sources` | `weatherV2Ipc.listCalendarSources()` | — | `Promise<CalendarSource[]>` | Lists local and external read-only calendar sources (`local`, `ics`, `outlook`, `google`). |
| 53 | `add_calendar_source` | `weatherV2Ipc.addCalendarSource(input)` | `{ input: NewCalendarSourceInput }` | `Promise<CalendarSource>` | Validates HTTP(S) URL (rejecting `webcal://` with guidance) and persists with enforced `access_scope = "read_only"`. |
| 54 | `sync_calendar_source` | `weatherV2Ipc.syncCalendarSource(sourceId, defaultCityId?)` | `{ sourceId: number, defaultCityId?: number \| null }` | `Promise<IcsImportResult>` | Enforces `read_only` & non-revoked status, downloads `.ics` (10 MiB / 12s cap), parses RFC 5545 events, evaluates weather risk links, and publishes `CalendarSynced`. |
| 55 | `revoke_calendar_source` | `weatherV2Ipc.revokeCalendarSource(sourceId)` | `{ sourceId: number }` | `Promise<CalendarSource>` | Atomically sets `auth_status = "revoked"` and wipes stored `source_url` to `NULL`. |
| 56 | `delete_calendar_source` | `weatherV2Ipc.deleteCalendarSource(sourceId)` | `{ sourceId: number }` | `Promise<void>` | Deletes source and cascades all synced `calendar_events` & `calendar_weather_links`. |
| 57 | `import_ics_content` | `weatherV2Ipc.importIcsContent(sourceName, icsText, defaultCityId?)` | `{ sourceName: string, icsText: string, defaultCityId?: number \| null }` | `Promise<IcsImportResult>` | Parses pasted/local RFC 5545 `.ics` text directly, links weather risks, and publishes `CalendarSynced`. |
| 58 | `list_calendar_events` | `weatherV2Ipc.listCalendarEvents(startDate, endDate, cityId?)` | `{ startDate: string, endDate: string, cityId?: number \| null }` | `Promise<CalendarEventItem[]>` | Returns events within date range with fresh `CalendarWeatherLink` risk evaluations (`low` / `medium` / `high` / `unknown`). |
| 59 | `add_calendar_event` | `weatherV2Ipc.addCalendarEvent(input)` | `{ input: NewCalendarEventInput }` | `Promise<CalendarEventItem>` | Creates a local calendar event and evaluates its weather risk link immediately. |
| 60 | `delete_calendar_event` | `weatherV2Ipc.deleteCalendarEvent(eventId)` | `{ eventId: number }` | `Promise<void>` | Deletes event and cascades its `calendar_weather_links` entry. |

#### A.17 Weather Confidence Center (1 Command)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 61 | `get_confidence_report` | `weatherV2Ipc.getConfidenceReport(cityId, forceRefresh = false)` | `{ cityId: number, forceRefresh?: boolean }` | `Promise<ConfidenceReport>` | Concurrently fetches Open-Meteo Multi-Model (ECMWF/GFS/ICON) & 40-member ICON Ensemble, verifies past `forecast_runs` against reanalysis for MAE, updates `data_source_status`, caches 15 min, and returns report with mandatory `scientificDisclaimer`. |

#### A.18 Weather Automation Engine (6 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 62 | `list_automation_rules` | `weatherV2Ipc.listAutomationRules()` | — | `Promise<AutomationRule[]>` | Lists all saved automation rules (including 2 disabled-by-default starter templates). |
| 63 | `save_automation_rule` | `weatherV2Ipc.saveAutomationRule(input)` | `{ input: AutomationRuleInput }` | `Promise<AutomationRule>` | Validates triggers, operators, conditions, and **strict 5-action security allowlist** (hard-rejecting shell/PowerShell actions); creates `v1` or increments `rule_version` on update. |
| 64 | `toggle_automation_rule` | `weatherV2Ipc.toggleAutomationRule(ruleId, enabled)` | `{ ruleId: number, enabled: boolean }` | `Promise<AutomationRule>` | Enables or disables a rule cleanly. |
| 65 | `delete_automation_rule` | `weatherV2Ipc.deleteAutomationRule(ruleId)` | `{ ruleId: number }` | `Promise<void>` | Deletes rule and cascades `automation_executions`. |
| 66 | `test_automation_rule` | `weatherV2Ipc.testAutomationRule(ruleId, cityId)` | `{ ruleId: number, cityId: number }` | `Promise<AutomationExecution>` | Executes a dry-run test (`isTest = true`, bypassing cooldown) against live city weather, logs execution, and publishes `AutomationTriggered`. |
| 67 | `list_automation_executions` | `weatherV2Ipc.listAutomationExecutions(limit = 50)` | `{ limit?: number }` | `Promise<AutomationExecution[]>` | Returns recent automation audit logs (`limit` clamped `1..200`). |

#### A.19 Weather Travel Planner (6 Commands)

| # | IPC Command | Frontend Method | Input Parameters | Return Type | Behavior |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 68 | `list_travel_plans` | `weatherV2Ipc.listTravelPlans()` | — | `Promise<TravelPlan[]>` | Lists all plans with ordered destinations and cached weather snapshots. |
| 69 | `create_travel_plan` | `weatherV2Ipc.createTravelPlan(input)` | `{ input: NewTravelPlanInput }` | `Promise<TravelPlan>` | Creates a new multi-destination travel plan. |
| 70 | `delete_travel_plan` | `weatherV2Ipc.deleteTravelPlan(planId)` | `{ planId: number }` | `Promise<void>` | Deletes plan and cascades destinations & weather snapshots. |
| 71 | `add_travel_destination` | `weatherV2Ipc.addTravelDestination(input)` | `{ input: NewTravelDestinationInput }` | `Promise<TravelPlan>` | Validates date range (capped at 31 days), appends stop, immediately evaluates 16-day forecast or 3-year historical climate averages, and returns refreshed `TravelPlan`. |
| 72 | `delete_travel_destination` | `weatherV2Ipc.deleteTravelDestination(destinationId)` | `{ destinationId: number }` | `Promise<void>` | Removes a stop and cascades its weather snapshot. |
| 73 | `refresh_travel_plan_weather` | `weatherV2Ipc.refreshTravelPlanWeather(planId)` | `{ planId: number }` | `Promise<TravelPlan>` | Re-evaluates all stops against today's date (auto-upgrading trips entering the 16-day horizon from climate estimates to live forecasts). |

---

## Section B: Unified Tauri Events (`WeatherEvent` Schema v2.0)

Backend services communicate reactively with the React UI via `@tauri-apps/api/event::listen`.

### B.1 Central Weather Event Bus Stream (`weather-event`)
Every non-deduplicated event published to `WeatherEventBus` is emitted to the frontend on channel **`weather-event`** with the unified Schema `2.0` payload:

```json
{
  "eventId": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "eventType": "WeatherUpdated",
  "cityId": 1,
  "occurredAt": "2026-12-29T08:00:00.123Z",
  "source": "open_meteo_forecast",
  "payload": {
    "cityId": 1,
    "cityName": "北京",
    "temperature": 4.2,
    "weatherCode": 0,
    "scene": "clear",
    "solarPhase": "sunrise",
    "fromCache": false,
    "fetchedAt": "2026-12-29T08:00:00Z"
  },
  "schemaVersion": "2.0"
}
```

| `eventType` | Emitting Source | Payload Highlights |
| :--- | :--- | :--- |
| `WeatherUpdated` | `open_meteo_forecast` | `cityId`, `cityName`, `temperature`, `weatherCode`, `scene`, `solarPhase`, `fromCache`, `fetchedAt` |
| `AlertTriggered` | `cma` / `nws` / `meteoalarm` / `jma` | `cityId`, `cityName`, `alertUid`, `event`, `severity`, `headline`, `provider` |
| `ThemeChanged` | `weather_ambient` / `automation_engine` | `slug`, `name`, `scene`, `timePhase`, `autoThemeEnabled`, optional `ruleId` |
| `WallpaperChanged` | `wallpaper_manager` | `active`, `paused`, `sceneKey`, `profileId`, `appliedPath`, optional `restored` |
| `CalendarSynced` | `calendar_service` | `sourceId`, `sourceName`, `importedCount`, `skippedCount` |
| `AutomationTriggered` | `automation_engine` | `ruleId`, `ruleName`, `cityId`, `cityName`, `status`, `triggerSummary`, `actionsExecuted`, `isTest` |

### B.2 Dedicated Desktop & Automation Tauri Events

| Event Name | Payload Type | Description |
| :--- | :--- | :--- |
| `ambient-state-changed` | `AmbientState` | Emitted when default city weather refresh auto-switches the desktop theme. |
| `automation-expand-widget` | `{ ruleId, ruleName, cityId, cityName }` | Sent by allowlisted `expand_widget` action to transition widget into `expanded` mode. |
| `automation-ai-summary` | `{ ruleId, ruleName, cityId, cityName, summary }` | Sent by allowlisted `generate_ai_summary` action with rule-engine weather briefing. |
| `window-visibility-changed` | `boolean` | Pauses/resumes `WeatherBackground` Canvas rendering when hidden to tray or shown. |
| `tray-set-mode` | `"compact" \| "expanded" \| "detail"` | System tray mode switch signal. |
| `tray-refresh` / `tray-toggle-top` / `tray-toggle-lock` / `tray-open-settings` | `()` | System tray quick-action commands. |

---

## Section C: External Weather, Multi-Model, Ensemble, Alert & OS APIs

All external weather, multi-model, ensemble, alert, calendar ICS, reverse geocoding, and AI requests run inside the Rust backend using `reqwest 0.12` (`rustls-tls`). **Zero synthetic weather data is ever generated in production.**

### C.1 Open-Meteo Core APIs (Forecast, Geocoding, Air Quality, Historical Archive)
- **Forecast:** `GET https://api.open-meteo.com/v1/forecast` — 15 current fields (`temperature_2m`, `apparent_temperature`, `relative_humidity_2m`, `precipitation`, `rain`, `showers`, `snowfall`, `weather_code`, `cloud_cover`, `pressure_msl`, `wind_speed_10m`, `wind_direction_10m`, `wind_gusts_10m`, `is_day`, `visibility` + `uv_index`), 48h hourly (`forecast_hours=48`), 16d daily (`forecast_days=16`), `timezone=auto`. Cached in `weather_cache` with offline `isStale` fallback.
- **Geocoding:** `GET https://geocoding-api.open-meteo.com/v1/search?name={query}&count=12&language={zh|en}&format=json` (auto-falls back to `en` when ASCII query returns empty on `zh`).
- **Air Quality:** `GET https://air-quality-api.open-meteo.com/v1/air-quality?latitude={lat}&longitude={lon}&current=european_aqi,us_aqi,pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone,uv_index&timezone=auto` (fault-isolated optional enrichment).
- **Historical Archive (ERA5):** `GET https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={YYYY-MM-DD}&end_date={YYYY-MM-DD}&daily=...&timezone=auto` (supports `1940-01-01` to `today`, ~2–5 day publication lag; backs History, Time Machine, Annual Weather Reports, Forecast MAE Verification, and Travel Planner >16d 3-year climate reference).

### C.2 Open-Meteo Multi-Model Comparison API (`v1.5.0` / `v2.0.0`)
- **Endpoint:**
  ```text
  GET https://api.open-meteo.com/v1/forecast
      ?latitude={lat:.4}&longitude={lon:.4}
      &hourly=temperature_2m,precipitation_probability
      &forecast_days=3
      &models=ecmwf_ifs025,gfs_seamless,icon_seamless
      &timezone=auto
  ```
- **Models Compared:**
  - `ecmwf_ifs025` — ECMWF IFS 0.25° Global Deterministic
  - `gfs_seamless` — NOAA/NCEP GFS Seamless
  - `icon_seamless` — DWD ICON Seamless
- **Metrics Computed (`services/confidence_engine.rs`):** Per-hour temperature range `spreadTemp = max - min` (for hours with ≥ 2 valid models), 72-hour mean `avgInterModelSpreadC`, qualitative agreement label (`< 1.2°C` high, `1.2~2.5°C` medium, `> 2.5°C` divergent), and per-model hourly precipitation probabilities. Latency & status recorded to `data_source_status` (`open_meteo_multi_model`).

### C.3 Open-Meteo Ensemble API (`v1.5.0` / `v2.0.0`)
- **Endpoint:**
  ```text
  GET https://ensemble-api.open-meteo.com/v1/ensemble
      ?latitude={lat:.4}&longitude={lon:.4}
      &hourly=temperature_2m
      &forecast_days=3
      &models=icon_seamless
      &timezone=auto
  ```
- **Statistical Computation:** Dynamically discovers all `temperature_2m_member*` arrays (40 DWD ICON perturbed ensemble members) and calculates exact linearly interpolated `p10Temp`, `medianTemp` (P50), `p90Temp`, and unbiased sample standard deviation `stdDevTemp` per hour. Latency & status recorded to `data_source_status` (`open_meteo_ensemble`).

### C.4 RainViewer Weather Maps API
- **Manifest Endpoint:** `GET https://api.rainviewer.com/public/weather-maps.json` (cached 5 min in `radar_cache`).
- **Dynamic Tile URL:** `{host}{path}/256/{z}/{x}/{y}/2/1_1.png`
- **Free-Tier Enforcement:** Historical `radar.past` frames only (~2 hours at 10-min intervals, `hasNowcast = false`), strict `maxZoom = 7`, visible `Radar data © RainViewer` attribution, zero synthetic precipitation frames.

### C.5 All 4 Live Official Weather Alert APIs (`AlertProviderRegistry`)

Weather v2.0.0 routes alert lookups through `WeatherAlertProvider` implementations registered in `AlertProviderRegistry` (`src-tauri/src/providers/alerts.rs`), normalizing every agency's native schema into unified CAP severity (`Extreme` / `Severe` / `Moderate` / `Minor` / `Unknown`) and deduplicating via `weather_alerts.alert_uid`:

| Region / Provider | Official Authority (`provider_id`) | Live Public Endpoint & Protocol | Coverage & Severity Mapping |
| :--- | :--- | :--- | :--- |
| **1. China (`CMA / NMC`)** | China Meteorological Administration / National Meteorological Center (`cma`, `CmaAlertProvider`) | `GET https://www.nmc.cn/rest/findAlarm?pageNo=1&pageSize=100` (JSON national active alarm feed matched by province/city/coordinates; fallback link `https://www.nmc.cn/publish/alarm.html`) | **Mainland China (`CN`)**. Maps 4-color Chinese warning levels: 红色 → `Extreme`, 橙色 → `Severe`, 黄色 → `Moderate`, 蓝色 → `Minor`. |
| **2. United States (`NWS`)** | NOAA National Weather Service (`nws`, `NwsAlertProvider`) | `GET https://api.weather.gov/alerts/active?point={lat:.4},{lon:.4}` (`Accept: application/geo+json`, compliant `User-Agent`) | **US states, DC & territories (`US`, `PR`, `GU`, `VI`, `AS`, `MP`)**. Direct CAP severity (`Extreme` / `Severe` / `Moderate` / `Minor`). |
| **3. Europe (`MeteoAlarm`)** | EUMETNET MeteoAlarm (`meteoalarm`, `MeteoAlarmProvider`) | `GET https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-{slug}` (Official CAP 1.2 / Atom XML regional feeds per European country) | **30+ European countries** (DE, FR, GB, IT, ES, NL, BE, AT, CH, PL, SE, NO, FI, DK, PT, IE, GR, CZ, HU, etc.). Maps Red/Orange/Yellow/Green CAP levels to `Extreme` / `Severe` / `Moderate` / `Minor`. |
| **4. Japan (`JMA`)** | Japan Meteorological Agency (`jma`, `JmaAlertProvider`) | `GET https://www.jma.go.jp/bosai/warning/data/warning/{officeCode}.json` (Official Bosai JSON resolved via `JmaOfficeInfo` prefecture/coordinate lookup; web link `https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code={officeCode}`) | **Japan (`JP`)**. Resolves city prefecture/coordinates to JMA office code; maps 特別警報 → `Extreme`, 警報 → `Severe`, 注意報 → `Moderate` / `Minor`. |

- **Outside Covered Regions:** Returns `WeatherAlertsResponse { supported: false, providerName, coverageNotice, activeAlerts: [] }` honestly without fabricating "all clear" data.
- **Deduplication & Notification:** Only alerts with `notified_at IS NULL` meeting `UserSettings.alertMinSeverity` trigger a single Windows toast notification and emit `AlertTriggered` on the Event Bus.

### C.6 Map Basemap Tiles (MapLibre GL JS v5 — Radar & Travel Route Map)
1. **Tier 1 (Primary):** OpenFreeMap dark vector style (`https://tiles.openfreemap.org/styles/dark`)
2. **Tier 2 (Fallback):** CARTO Dark Matter raster tiles (`https://{a,b,c,d}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png`)
3. **Tier 3 (Offline):** Local procedural dark MapLibre graticule style JSON (zero external network calls)

### C.7 Read-Only External Calendar ICS Feeds (`calendar_service.rs`)
- **Providers:** Standard HTTPS `.ics` URL (`ics`), Microsoft Outlook published read-only `.ics` (`outlook`), Google Calendar private read-only `.ics` (`google`).
- **Guardrails:** `Accept: text/calendar, text/plain;q=0.9`, 12s timeout, **10 MiB max payload** (`MAX_ICS_PAYLOAD_BYTES`), strictly enforced `access_scope == "read_only"`, rejected immediately when `auth_status == "revoked"`.

### C.8 OpenAI-Compatible BYOK AI & Local Rule Engine
- **Endpoint:** `POST {aiBaseUrl}/chat/completions` (`Authorization: Bearer <key>`, 30s timeout, `temperature` clamped `0.0..2.0`).
- **Token-Trimmed Grounded Context:** Up to 36 primary hourly points, 12 compare-city hourly points, 60 historical days, 30 local records, and 8 recent chat messages (`ai_contexts` audited).
- **Windows Credential Manager:** Keys stored exclusively via `keyring` (`com.weather.desktop` / `ai_api_key`), redacted to `[REDACTED]` in any error path.
- **Zero-Key / Offline Fallback:** Deterministic 9-intent Rust local rule engine (`mode: "local_rule_engine"`).

### C.9 Windows Native OS APIs & Reverse Geocoding
- **Opt-In Geolocation:** WinRT `Windows::Devices::Geolocation::Geolocator` (`autoLocationEnabled: false` by default) + BigDataCloud reverse geocoding (`https://api.bigdatacloud.net/data/reverse-geocode-client`).
- **Dynamic Wallpaper:** Win32 `SystemParametersInfoW` (`SPI_GETDESKWALLPAPER` / `SPI_SETDESKWALLPAPER`, `SPIF_UPDATEINIFILE | SPIF_SENDCHANGE`).
- **Safe Automation Alert Sound:** Win32 `MessageBeep` (`MB_OK`, `MB_ICONASTERISK`, `MB_ICONEXCLAMATION`, `MB_ICONHAND`, `MB_ICONQUESTION`) — zero subprocess/shell execution.
