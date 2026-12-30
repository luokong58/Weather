import { create } from "zustand";
import { isTauriRuntime } from "@/services/ipc";
import { weatherV2Ipc } from "@/services/ipcV2";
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
  IntelligenceSubTab,
  LifestyleBundle,
  NewCalendarEventInput,
  NewCalendarSourceInput,
  NewTravelDestinationInput,
  NewTravelPlanInput,
  NewWallpaperProfileInput,
  PrimaryNavSection,
  TimeMachineTimelineResponse,
  TravelPlan,
  WallpaperConfigPatch,
  WallpaperStatus,
  WeatherEvent,
  WeatherHomeSubTab,
} from "@/types/v2";

function extractMsg(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return "操作失败，请稍后重试";
}

export interface V2StoreState {
  primarySection: PrimaryNavSection;
  homeSubTab: WeatherHomeSubTab;
  intelligenceSubTab: IntelligenceSubTab;
  copilotSidebarOpen: boolean;

  recentEvents: WeatherEvent[];
  ambientState: AmbientState | null;
  ambientLoading: boolean;
  wallpaperStatus: WallpaperStatus | null;
  wallpaperLoading: boolean;

  lifestyleByCity: Record<number, LifestyleBundle>;
  lifestyleLoading: boolean;
  lifestyleError: string | null;

  copilotBriefingByCity: Record<number, CopilotBriefing>;
  copilotLoading: boolean;

  timelineByKey: Record<string, TimeMachineTimelineResponse>;
  timelineLoading: boolean;
  timelineError: string | null;
  annualReportByKey: Record<string, AnnualWeatherReport>;
  annualReportLoading: boolean;
  annualReportError: string | null;

  calendarSources: CalendarSource[];
  calendarEvents: CalendarEventItem[];
  calendarLoading: boolean;
  calendarError: string | null;

  confidenceByCity: Record<number, ConfidenceReport>;
  confidenceLoading: boolean;
  confidenceError: string | null;

  automationRules: AutomationRule[];
  automationExecutions: AutomationExecution[];
  automationLoading: boolean;
  automationError: string | null;

  travelPlans: TravelPlan[];
  activeTravelPlanId: number | null;
  travelLoading: boolean;
  travelError: string | null;

  // Navigation & UI
  setPrimarySection: (section: PrimaryNavSection) => void;
  setHomeSubTab: (tab: WeatherHomeSubTab) => void;
  setIntelligenceSubTab: (tab: IntelligenceSubTab) => void;
  setCopilotSidebarOpen: (open: boolean) => void;
  toggleCopilotSidebar: () => void;
  hydrateV2Bridge: () => void;

  // Event Bus
  loadRecentEvents: (limit?: number) => Promise<void>;
  pushLiveEvent: (event: WeatherEvent) => void;

  // Ambient & Wallpaper
  loadAmbientState: (cityId?: number | null) => Promise<void>;
  selectTheme: (slug: string, autoThemeEnabled?: boolean) => Promise<void>;
  toggleAutoTheme: (enabled: boolean, cityId?: number | null) => Promise<void>;
  loadWallpaperStatus: () => Promise<void>;
  applyDynamicWallpaper: (cityId?: number | null, profileId?: number | null) => Promise<WallpaperStatus | null>;
  pauseDynamicWallpaper: (paused: boolean) => Promise<void>;
  restoreOriginalWallpaper: () => Promise<void>;
  updateWallpaperConfig: (patch: WallpaperConfigPatch) => Promise<void>;
  addWallpaperProfile: (input: NewWallpaperProfileInput) => Promise<void>;
  deleteWallpaperProfile: (profileId: number) => Promise<void>;

  // Lifestyle
  loadLifestyle: (cityId: number, withAi?: boolean) => Promise<void>;

  // Copilot
  loadCopilotBriefing: (cityId: number) => Promise<void>;

  // Time Machine
  loadTimeMachineTimeline: (cityId: number, startDate: string, endDate: string) => Promise<void>;
  loadAnnualWeatherReport: (cityId: number, year: number, forceRefresh?: boolean) => Promise<AnnualWeatherReport | null>;

  // Calendar
  loadCalendarSources: () => Promise<void>;
  addCalendarSource: (input: NewCalendarSourceInput) => Promise<CalendarSource | null>;
  syncCalendarSource: (sourceId: number, defaultCityId?: number | null) => Promise<IcsImportResult | null>;
  revokeCalendarSource: (sourceId: number) => Promise<void>;
  deleteCalendarSource: (sourceId: number) => Promise<void>;
  importIcsContent: (sourceName: string, icsText: string, defaultCityId?: number | null) => Promise<IcsImportResult | null>;
  loadCalendarEvents: (startDate: string, endDate: string, cityId?: number | null) => Promise<void>;
  addCalendarEvent: (input: NewCalendarEventInput, rangeStart: string, rangeEnd: string) => Promise<void>;
  deleteCalendarEvent: (eventId: number, rangeStart: string, rangeEnd: string, cityId?: number | null) => Promise<void>;

  // Confidence
  loadConfidenceReport: (cityId: number, forceRefresh?: boolean) => Promise<void>;

  // Automation
  loadAutomationData: () => Promise<void>;
  saveAutomationRule: (input: AutomationRuleInput) => Promise<AutomationRule | null>;
  toggleAutomationRule: (ruleId: number, enabled: boolean) => Promise<void>;
  deleteAutomationRule: (ruleId: number) => Promise<void>;
  testAutomationRule: (ruleId: number, cityId: number) => Promise<AutomationExecution | null>;

  // Travel Planner
  loadTravelPlans: () => Promise<void>;
  setActiveTravelPlanId: (planId: number | null) => void;
  createTravelPlan: (input: NewTravelPlanInput) => Promise<TravelPlan | null>;
  deleteTravelPlan: (planId: number) => Promise<void>;
  addTravelDestination: (input: NewTravelDestinationInput) => Promise<TravelPlan | null>;
  deleteTravelDestination: (destinationId: number) => Promise<void>;
  refreshTravelPlanWeather: (planId: number) => Promise<TravelPlan | null>;
}

export const useV2Store = create<V2StoreState>((set, get) => ({
  primarySection: "home",
  homeSubTab: "overview",
  intelligenceSubTab: "lifestyle",
  copilotSidebarOpen: false,

  recentEvents: [],
  ambientState: null,
  ambientLoading: false,
  wallpaperStatus: null,
  wallpaperLoading: false,

  lifestyleByCity: {},
  lifestyleLoading: false,
  lifestyleError: null,

  copilotBriefingByCity: {},
  copilotLoading: false,

  timelineByKey: {},
  timelineLoading: false,
  timelineError: null,
  annualReportByKey: {},
  annualReportLoading: false,
  annualReportError: null,

  calendarSources: [],
  calendarEvents: [],
  calendarLoading: false,
  calendarError: null,

  confidenceByCity: {},
  confidenceLoading: false,
  confidenceError: null,

  automationRules: [],
  automationExecutions: [],
  automationLoading: false,
  automationError: null,

  travelPlans: [],
  activeTravelPlanId: null,
  travelLoading: false,
  travelError: null,

  setPrimarySection: (section) => set({ primarySection: section }),
  setHomeSubTab: (tab) => set({ homeSubTab: tab }),
  setIntelligenceSubTab: (tab) => set({ intelligenceSubTab: tab }),
  setCopilotSidebarOpen: (open) => set({ copilotSidebarOpen: open }),
  toggleCopilotSidebar: () => set((s) => ({ copilotSidebarOpen: !s.copilotSidebarOpen })),

  hydrateV2Bridge: () => {
    if (typeof window === "undefined") return;
    const bridge = (window as unknown as { __WEATHER_V2_TEST_BRIDGE__?: Partial<V2StoreState> })
      .__WEATHER_V2_TEST_BRIDGE__;
    if (bridge) {
      set(bridge);
    }
  },

  loadRecentEvents: async (limit = 40) => {
    if (!isTauriRuntime()) return;
    try {
      const recentEvents = await weatherV2Ipc.listRecentEvents(limit);
      set({ recentEvents });
    } catch {
      // Non-fatal diagnostics fetch
    }
  },

  pushLiveEvent: (event) =>
    set((s) => ({
      recentEvents: [event, ...s.recentEvents.filter((e) => e.eventId !== event.eventId)].slice(0, 60),
    })),

  loadAmbientState: async (cityId) => {
    if (!isTauriRuntime()) return;
    set({ ambientLoading: true });
    try {
      const ambientState = await weatherV2Ipc.getAmbientState(cityId);
      set({ ambientState, ambientLoading: false });
    } catch {
      set({ ambientLoading: false });
    }
  },

  selectTheme: async (slug, autoThemeEnabled) => {
    if (!isTauriRuntime()) return;
    const ambientState = await weatherV2Ipc.setActiveTheme(slug, autoThemeEnabled);
    set({ ambientState });
  },

  toggleAutoTheme: async (enabled, cityId) => {
    if (!isTauriRuntime()) return;
    const ambientState = await weatherV2Ipc.setAutoThemeEnabled(enabled, cityId);
    set({ ambientState });
  },

  loadWallpaperStatus: async () => {
    if (!isTauriRuntime()) return;
    set({ wallpaperLoading: true });
    try {
      const wallpaperStatus = await weatherV2Ipc.getWallpaperStatus();
      set({ wallpaperStatus, wallpaperLoading: false });
    } catch {
      set({ wallpaperLoading: false });
    }
  },

  applyDynamicWallpaper: async (cityId, profileId) => {
    if (!isTauriRuntime()) return null;
    set({ wallpaperLoading: true });
    try {
      const wallpaperStatus = await weatherV2Ipc.applyDynamicWallpaper(cityId, profileId);
      set({ wallpaperStatus, wallpaperLoading: false });
      return wallpaperStatus;
    } catch {
      set({ wallpaperLoading: false });
      return null;
    }
  },

  pauseDynamicWallpaper: async (paused) => {
    if (!isTauriRuntime()) return;
    const wallpaperStatus = await weatherV2Ipc.pauseDynamicWallpaper(paused);
    set({ wallpaperStatus });
  },

  restoreOriginalWallpaper: async () => {
    if (!isTauriRuntime()) return;
    const wallpaperStatus = await weatherV2Ipc.restoreOriginalWallpaper();
    set({ wallpaperStatus });
  },

  updateWallpaperConfig: async (patch) => {
    if (!isTauriRuntime()) return;
    const wallpaperStatus = await weatherV2Ipc.updateWallpaperConfig(patch);
    set({ wallpaperStatus });
  },

  addWallpaperProfile: async (input) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.addWallpaperProfile(input);
    await get().loadWallpaperStatus();
  },

  deleteWallpaperProfile: async (profileId) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.deleteWallpaperProfile(profileId);
    await get().loadWallpaperStatus();
  },

  loadLifestyle: async (cityId, withAi = false) => {
    if (!isTauriRuntime()) return;
    set({ lifestyleLoading: true, lifestyleError: null });
    try {
      const bundle = await weatherV2Ipc.getLifestyleRecommendations(cityId, withAi);
      set((s) => ({
        lifestyleByCity: { ...s.lifestyleByCity, [cityId]: bundle },
        lifestyleLoading: false,
      }));
    } catch (err) {
      set({ lifestyleLoading: false, lifestyleError: extractMsg(err) });
    }
  },

  loadCopilotBriefing: async (cityId) => {
    if (!isTauriRuntime()) return;
    set({ copilotLoading: true });
    try {
      const briefing = await weatherV2Ipc.getCopilotBriefing(cityId);
      set((s) => ({
        copilotBriefingByCity: { ...s.copilotBriefingByCity, [cityId]: briefing },
        copilotLoading: false,
      }));
    } catch {
      set({ copilotLoading: false });
    }
  },

  loadTimeMachineTimeline: async (cityId, startDate, endDate) => {
    if (!isTauriRuntime()) return;
    const key = `${cityId}:${startDate}:${endDate}`;
    set({ timelineLoading: true, timelineError: null });
    try {
      const resp = await weatherV2Ipc.getTimeMachineTimeline(cityId, startDate, endDate);
      set((s) => ({
        timelineByKey: { ...s.timelineByKey, [key]: resp },
        timelineLoading: false,
      }));
    } catch (err) {
      set({ timelineLoading: false, timelineError: extractMsg(err) });
    }
  },

  loadAnnualWeatherReport: async (cityId, year, forceRefresh = false) => {
    if (!isTauriRuntime()) return null;
    const key = `${cityId}:${year}`;
    set({ annualReportLoading: true, annualReportError: null });
    try {
      const report = await weatherV2Ipc.getAnnualWeatherReport(cityId, year, forceRefresh);
      set((s) => ({
        annualReportByKey: { ...s.annualReportByKey, [key]: report },
        annualReportLoading: false,
      }));
      return report;
    } catch (err) {
      set({ annualReportLoading: false, annualReportError: extractMsg(err) });
      return null;
    }
  },

  loadCalendarSources: async () => {
    if (!isTauriRuntime()) return;
    try {
      const calendarSources = await weatherV2Ipc.listCalendarSources();
      set({ calendarSources });
    } catch (err) {
      set({ calendarError: extractMsg(err) });
    }
  },

  addCalendarSource: async (input) => {
    if (!isTauriRuntime()) return null;
    try {
      const src = await weatherV2Ipc.addCalendarSource(input);
      await get().loadCalendarSources();
      return src;
    } catch (err) {
      set({ calendarError: extractMsg(err) });
      return null;
    }
  },

  syncCalendarSource: async (sourceId, defaultCityId) => {
    if (!isTauriRuntime()) return null;
    set({ calendarLoading: true, calendarError: null });
    try {
      const res = await weatherV2Ipc.syncCalendarSource(sourceId, defaultCityId);
      await get().loadCalendarSources();
      set({ calendarLoading: false });
      return res;
    } catch (err) {
      set({ calendarLoading: false, calendarError: extractMsg(err) });
      return null;
    }
  },

  revokeCalendarSource: async (sourceId) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.revokeCalendarSource(sourceId);
    await get().loadCalendarSources();
  },

  deleteCalendarSource: async (sourceId) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.deleteCalendarSource(sourceId);
    await get().loadCalendarSources();
  },

  importIcsContent: async (sourceName, icsText, defaultCityId) => {
    if (!isTauriRuntime()) return null;
    set({ calendarLoading: true, calendarError: null });
    try {
      const res = await weatherV2Ipc.importIcsContent(sourceName, icsText, defaultCityId);
      await get().loadCalendarSources();
      set({ calendarLoading: false });
      return res;
    } catch (err) {
      set({ calendarLoading: false, calendarError: extractMsg(err) });
      return null;
    }
  },

  loadCalendarEvents: async (startDate, endDate, cityId) => {
    if (!isTauriRuntime()) return;
    set({ calendarLoading: true, calendarError: null });
    try {
      const calendarEvents = await weatherV2Ipc.listCalendarEvents(startDate, endDate, cityId);
      set({ calendarEvents, calendarLoading: false });
    } catch (err) {
      set({ calendarLoading: false, calendarError: extractMsg(err) });
    }
  },

  addCalendarEvent: async (input, rangeStart, rangeEnd) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.addCalendarEvent(input);
    await get().loadCalendarEvents(rangeStart, rangeEnd, input.cityId);
  },

  deleteCalendarEvent: async (eventId, rangeStart, rangeEnd, cityId) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.deleteCalendarEvent(eventId);
    await get().loadCalendarEvents(rangeStart, rangeEnd, cityId);
  },

  loadConfidenceReport: async (cityId, forceRefresh = false) => {
    if (!isTauriRuntime()) return;
    set({ confidenceLoading: true, confidenceError: null });
    try {
      const report = await weatherV2Ipc.getConfidenceReport(cityId, forceRefresh);
      set((s) => ({
        confidenceByCity: { ...s.confidenceByCity, [cityId]: report },
        confidenceLoading: false,
      }));
    } catch (err) {
      set({ confidenceLoading: false, confidenceError: extractMsg(err) });
    }
  },

  loadAutomationData: async () => {
    if (!isTauriRuntime()) return;
    set({ automationLoading: true, automationError: null });
    try {
      const [automationRules, automationExecutions] = await Promise.all([
        weatherV2Ipc.listAutomationRules(),
        weatherV2Ipc.listAutomationExecutions(50),
      ]);
      set({ automationRules, automationExecutions, automationLoading: false });
    } catch (err) {
      set({ automationLoading: false, automationError: extractMsg(err) });
    }
  },

  saveAutomationRule: async (input) => {
    if (!isTauriRuntime()) return null;
    try {
      const saved = await weatherV2Ipc.saveAutomationRule(input);
      await get().loadAutomationData();
      return saved;
    } catch (err) {
      set({ automationError: extractMsg(err) });
      return null;
    }
  },

  toggleAutomationRule: async (ruleId, enabled) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.toggleAutomationRule(ruleId, enabled);
    await get().loadAutomationData();
  },

  deleteAutomationRule: async (ruleId) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.deleteAutomationRule(ruleId);
    await get().loadAutomationData();
  },

  testAutomationRule: async (ruleId, cityId) => {
    if (!isTauriRuntime()) return null;
    try {
      const exec = await weatherV2Ipc.testAutomationRule(ruleId, cityId);
      await get().loadAutomationData();
      return exec;
    } catch (err) {
      set({ automationError: extractMsg(err) });
      return null;
    }
  },

  loadTravelPlans: async () => {
    if (!isTauriRuntime()) return;
    set({ travelLoading: true, travelError: null });
    try {
      const travelPlans = await weatherV2Ipc.listTravelPlans();
      const active = get().activeTravelPlanId;
      const nextActive =
        active && travelPlans.some((p) => p.id === active)
          ? active
          : (travelPlans[0]?.id ?? null);
      set({ travelPlans, activeTravelPlanId: nextActive, travelLoading: false });
    } catch (err) {
      set({ travelLoading: false, travelError: extractMsg(err) });
    }
  },

  setActiveTravelPlanId: (planId) => set({ activeTravelPlanId: planId }),

  createTravelPlan: async (input) => {
    if (!isTauriRuntime()) return null;
    try {
      const plan = await weatherV2Ipc.createTravelPlan(input);
      await get().loadTravelPlans();
      set({ activeTravelPlanId: plan.id });
      return plan;
    } catch (err) {
      set({ travelError: extractMsg(err) });
      return null;
    }
  },

  deleteTravelPlan: async (planId) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.deleteTravelPlan(planId);
    await get().loadTravelPlans();
  },

  addTravelDestination: async (input) => {
    if (!isTauriRuntime()) return null;
    set({ travelLoading: true, travelError: null });
    try {
      const plan = await weatherV2Ipc.addTravelDestination(input);
      await get().loadTravelPlans();
      set({ activeTravelPlanId: plan.id, travelLoading: false });
      return plan;
    } catch (err) {
      set({ travelLoading: false, travelError: extractMsg(err) });
      return null;
    }
  },

  deleteTravelDestination: async (destinationId) => {
    if (!isTauriRuntime()) return;
    await weatherV2Ipc.deleteTravelDestination(destinationId);
    await get().loadTravelPlans();
  },

  refreshTravelPlanWeather: async (planId) => {
    if (!isTauriRuntime()) return null;
    set({ travelLoading: true, travelError: null });
    try {
      const plan = await weatherV2Ipc.refreshTravelPlanWeather(planId);
      await get().loadTravelPlans();
      set({ travelLoading: false });
      return plan;
    } catch (err) {
      set({ travelLoading: false, travelError: extractMsg(err) });
      return null;
    }
  },
}));
