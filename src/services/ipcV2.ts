import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/services/ipc";
import type {
  AmbientState,
  AnnualWeatherReport,
  AutomationExecution,
  AutomationRule,
  AutomationRuleInput,
  CalendarEventItem,
  CalendarSource,
  ConfidenceReport,
  CopilotBriefing,
  IcsImportResult,
  LifestyleBundle,
  NewCalendarEventInput,
  NewCalendarSourceInput,
  NewTravelDestinationInput,
  NewTravelPlanInput,
  NewWallpaperProfileInput,
  TimeMachineTimelineResponse,
  TravelPlan,
  WallpaperConfigPatch,
  WallpaperProfile,
  WallpaperStatus,
  WeatherEvent,
} from "@/types/v2";

async function callV2<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(`TAURI_UNAVAILABLE: Command "${command}" requires Tauri desktop runtime.`);
  }
  return invoke<T>(command, args);
}

export const weatherV2Ipc = {
  // Event Bus Diagnostics
  listRecentEvents: (limit = 40) => callV2<WeatherEvent[]>("list_recent_events", { limit }),

  // Weather Ambient & Dynamic Wallpaper
  getAmbientState: (cityId?: number | null) =>
    callV2<AmbientState>("get_ambient_state", { cityId: cityId ?? null }),
  setActiveTheme: (slug: string, autoThemeEnabled?: boolean) =>
    callV2<AmbientState>("set_active_theme", { slug, autoThemeEnabled }),
  setAutoThemeEnabled: (enabled: boolean, cityId?: number | null) =>
    callV2<AmbientState>("set_auto_theme_enabled", { enabled, cityId: cityId ?? null }),

  getWallpaperStatus: () => callV2<WallpaperStatus>("get_wallpaper_status"),
  applyDynamicWallpaper: (cityId?: number | null, profileId?: number | null) =>
    callV2<WallpaperStatus>("apply_dynamic_wallpaper", {
      cityId: cityId ?? null,
      profileId: profileId ?? null,
    }),
  pauseDynamicWallpaper: (paused: boolean) =>
    callV2<WallpaperStatus>("pause_dynamic_wallpaper", { paused }),
  restoreOriginalWallpaper: () => callV2<WallpaperStatus>("restore_original_wallpaper"),
  updateWallpaperConfig: (patch: WallpaperConfigPatch) =>
    callV2<WallpaperStatus>("update_wallpaper_config", { patch }),
  addWallpaperProfile: (input: NewWallpaperProfileInput) =>
    callV2<WallpaperProfile>("add_wallpaper_profile", { input }),
  deleteWallpaperProfile: (profileId: number) =>
    callV2<void>("delete_wallpaper_profile", { profileId }),

  // Weather Lifestyle Engine
  getLifestyleRecommendations: (cityId: number, withAiExplanation = false) =>
    callV2<LifestyleBundle>("get_lifestyle_recommendations", {
      cityId,
      withAiExplanation,
    }),

  // AI Copilot Workspace
  getCopilotBriefing: (cityId: number) =>
    callV2<CopilotBriefing>("get_copilot_briefing", { cityId }),

  // Weather Time Machine & Annual Wrapped
  getTimeMachineTimeline: (cityId: number, startDate: string, endDate: string) =>
    callV2<TimeMachineTimelineResponse>("get_time_machine_timeline", {
      cityId,
      startDate,
      endDate,
    }),
  getAnnualWeatherReport: (cityId: number, year: number, forceRefresh = false) =>
    callV2<AnnualWeatherReport>("get_annual_weather_report", {
      cityId,
      year,
      forceRefresh,
    }),

  // Weather Calendar & Read-Only Connectors
  listCalendarSources: () => callV2<CalendarSource[]>("list_calendar_sources"),
  addCalendarSource: (input: NewCalendarSourceInput) =>
    callV2<CalendarSource>("add_calendar_source", { input }),
  syncCalendarSource: (sourceId: number, defaultCityId?: number | null) =>
    callV2<IcsImportResult>("sync_calendar_source", {
      sourceId,
      defaultCityId: defaultCityId ?? null,
    }),
  revokeCalendarSource: (sourceId: number) =>
    callV2<CalendarSource>("revoke_calendar_source", { sourceId }),
  deleteCalendarSource: (sourceId: number) =>
    callV2<void>("delete_calendar_source", { sourceId }),
  importIcsContent: (sourceName: string, icsText: string, defaultCityId?: number | null) =>
    callV2<IcsImportResult>("import_ics_content", {
      sourceName,
      icsText,
      defaultCityId: defaultCityId ?? null,
    }),
  listCalendarEvents: (startDate: string, endDate: string, cityId?: number | null) =>
    callV2<CalendarEventItem[]>("list_calendar_events", {
      startDate,
      endDate,
      cityId: cityId ?? null,
    }),
  addCalendarEvent: (input: NewCalendarEventInput) =>
    callV2<CalendarEventItem>("add_calendar_event", { input }),
  deleteCalendarEvent: (eventId: number) =>
    callV2<void>("delete_calendar_event", { eventId }),

  // Weather Confidence Center
  getConfidenceReport: (cityId: number, forceRefresh = false) =>
    callV2<ConfidenceReport>("get_confidence_report", { cityId, forceRefresh }),

  // Weather Automation Engine
  listAutomationRules: () => callV2<AutomationRule[]>("list_automation_rules"),
  saveAutomationRule: (input: AutomationRuleInput) =>
    callV2<AutomationRule>("save_automation_rule", { input }),
  toggleAutomationRule: (ruleId: number, enabled: boolean) =>
    callV2<AutomationRule>("toggle_automation_rule", { ruleId, enabled }),
  deleteAutomationRule: (ruleId: number) =>
    callV2<void>("delete_automation_rule", { ruleId }),
  testAutomationRule: (ruleId: number, cityId: number) =>
    callV2<AutomationExecution>("test_automation_rule", { ruleId, cityId }),
  listAutomationExecutions: (limit = 50) =>
    callV2<AutomationExecution[]>("list_automation_executions", { limit }),

  // Weather Travel Planner
  listTravelPlans: () => callV2<TravelPlan[]>("list_travel_plans"),
  createTravelPlan: (input: NewTravelPlanInput) =>
    callV2<TravelPlan>("create_travel_plan", { input }),
  deleteTravelPlan: (planId: number) => callV2<void>("delete_travel_plan", { planId }),
  addTravelDestination: (input: NewTravelDestinationInput) =>
    callV2<TravelPlan>("add_travel_destination", { input }),
  deleteTravelDestination: (destinationId: number) =>
    callV2<void>("delete_travel_destination", { destinationId }),
  refreshTravelPlanWeather: (planId: number) =>
    callV2<TravelPlan>("refresh_travel_plan_weather", { planId }),
};
