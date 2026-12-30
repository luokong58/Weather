import { invoke } from "@tauri-apps/api/core";
import type {
  AiAskRequest,
  AiAskResponse,
  AiConfig,
  AiConfigInput,
  AiConversation,
  AiMessage,
  AiTestResult,
  AutoLocationResult,
  City,
  CitySearchResult,
  DatabaseInfo,
  HistoricalWeatherResponse,
  NewCityInput,
  RadarManifest,
  UserSettings,
  WeatherAlertsResponse,
  WeatherBundle,
  WindowMode,
} from "@/types/weather";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

async function callIpc<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(`TAURI_UNAVAILABLE: Command "${command}" requires Tauri desktop runtime.`);
  }
  return invoke<T>(command, args);
}

export const weatherIpc = {
  // Settings & System
  getSettings: () => callIpc<UserSettings>("get_settings"),
  updateSettings: (settings: UserSettings) =>
    callIpc<UserSettings>("update_settings", { settings }),
  setAutostart: (enabled: boolean) => callIpc<boolean>("set_autostart", { enabled }),
  getAutostartStatus: () => callIpc<boolean>("get_autostart_status"),

  // Window & Tray
  setWindowMode: (mode: WindowMode, width?: number, height?: number) =>
    callIpc<void>("set_window_mode", { mode, width, height }),
  setAlwaysOnTop: (alwaysOnTop: boolean) =>
    callIpc<void>("set_always_on_top", { alwaysOnTop }),
  setPositionLocked: (locked: boolean) =>
    callIpc<void>("set_position_locked", { locked }),
  saveWindowBounds: () => callIpc<void>("save_window_bounds"),
  restoreWindowBounds: () => callIpc<void>("restore_window_bounds"),
  hideToTray: () => callIpc<void>("hide_to_tray"),
  quitApp: () => callIpc<void>("quit_app"),

  // Cities & Geolocation
  listCities: () => callIpc<City[]>("list_cities"),
  searchCities: (query: string, language?: string) =>
    callIpc<CitySearchResult[]>("search_cities", { query, language }),
  addCity: (input: NewCityInput) => callIpc<City>("add_city", { input }),
  deleteCity: (cityId: number) => callIpc<void>("delete_city", { cityId }),
  setDefaultCity: (cityId: number) => callIpc<City[]>("set_default_city", { cityId }),
  reorderCities: (cityIds: number[]) => callIpc<City[]>("reorder_cities", { cityIds }),
  detectCurrentLocation: () => callIpc<AutoLocationResult>("detect_current_location"),

  // Weather Forecast & Air Quality
  getWeatherForCity: (cityId: number, forceRefresh = false) =>
    callIpc<WeatherBundle>("get_weather_for_city", { cityId, forceRefresh }),
  refreshAllCitiesWeather: () => callIpc<WeatherBundle[]>("refresh_all_cities_weather"),

  // Radar
  getRadarManifest: (forceRefresh = false) =>
    callIpc<RadarManifest>("get_radar_manifest", { forceRefresh }),

  // Alerts
  getAlertsForCity: (cityId: number, forceRefresh = false) =>
    callIpc<WeatherAlertsResponse>("get_alerts_for_city", { cityId, forceRefresh }),

  // Historical Weather & Local Records
  getHistoricalWeather: (
    cityId: number,
    startDate: string,
    endDate: string,
    forceRefresh = false
  ) =>
    callIpc<HistoricalWeatherResponse>("get_historical_weather", {
      cityId,
      startDate,
      endDate,
      forceRefresh,
    }),

  // AI Assistant & Secure Credential Storage
  getAiConfig: () => callIpc<AiConfig>("get_ai_config"),
  saveAiConfig: (input: AiConfigInput) => callIpc<AiConfig>("save_ai_config", { input }),
  clearAiApiKey: () => callIpc<AiConfig>("clear_ai_api_key"),
  testAiConnection: () => callIpc<AiTestResult>("test_ai_connection"),
  listAiConversations: () => callIpc<AiConversation[]>("list_ai_conversations"),
  getAiMessages: (conversationId: number) =>
    callIpc<AiMessage[]>("get_ai_messages", { conversationId }),
  deleteAiConversation: (conversationId: number) =>
    callIpc<void>("delete_ai_conversation", { conversationId }),
  askAiAssistant: (request: AiAskRequest) =>
    callIpc<AiAskResponse>("ask_ai_assistant", { request }),

  // Database Management
  getDatabaseInfo: () => callIpc<DatabaseInfo>("get_database_info"),
  backupDatabase: (targetPath?: string) =>
    callIpc<string>("backup_database", { targetPath }),
  restoreDatabase: (sourcePath: string) =>
    callIpc<DatabaseInfo>("restore_database", { sourcePath }),
  clearWeatherCache: () => callIpc<number>("clear_weather_cache"),

  // External Link
  openExternalUrl: (url: string) => callIpc<void>("open_external_url", { url }),
};
