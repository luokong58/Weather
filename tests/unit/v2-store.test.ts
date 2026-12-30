import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useV2Store, type V2StoreState } from "@/stores/useV2Store";
import type {
  AmbientState,
  AutomationRule,
  CalendarSource,
  TravelPlan,
  WallpaperStatus,
  WeatherEvent,
} from "@/types/v2";

interface WindowWithV2Bridge extends Window {
  __WEATHER_V2_TEST_BRIDGE__?: Partial<V2StoreState>;
}

function resetV2Store(): void {
  useV2Store.setState({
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
  });
}

function makeEvent(id: string, eventType = "WeatherUpdated", cityId: number | null = 1): WeatherEvent {
  return {
    eventId: id,
    eventType,
    cityId,
    occurredAt: "2026-12-29T06:00:00Z",
    source: "open_meteo_forecast",
    payload: { tempC: 18.2 },
    schemaVersion: "2.0",
  };
}

function makeSampleAmbientState(): AmbientState {
  const activeTheme = {
    id: 1,
    slug: "weather-auto-clear",
    name: "晴空蔚蓝",
    category: "weather",
    triggerScene: "clear",
    timePhase: "day",
    gradientCss: "linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)",
    accentColor: "#38bdf8",
    surfaceOpacity: 0.9,
    animationIntensity: "normal",
    isBuiltin: true,
    isActive: true,
    dataSource: "weather_ambient",
    createdAt: "2026-12-29T00:00:00Z",
    updatedAt: "2026-12-29T00:00:00Z",
  };
  return {
    autoThemeEnabled: true,
    lowPowerMode: false,
    currentTimePhase: "day",
    currentScene: "clear",
    activeTheme,
    themes: [activeTheme],
    sunriseAt: "2026-12-29T07:32",
    sunsetAt: "2026-12-29T16:58",
    resolvedReason: "当前天气晴朗，已自动匹配主题",
  };
}

function makeSampleWallpaperStatus(): WallpaperStatus {
  return {
    active: true,
    paused: false,
    autoSwitch: true,
    lowPower: false,
    restoreOnExit: true,
    originalWallpaperPath: "C:\\Users\\Test\\original.jpg",
    currentAppliedPath: "C:\\Users\\Test\\weather_clear_day.png",
    activeProfileId: 1,
    lastSceneKey: "clear_day",
    monitorCount: 2,
    renderStrategy: "Windows 原生桌面壁纸 API (SystemParametersInfoW)",
    profiles: [],
  };
}

describe("useV2Store", () => {
  beforeEach(() => {
    resetV2Store();
    delete (window as WindowWithV2Bridge).__WEATHER_V2_TEST_BRIDGE__;
  });

  afterEach(() => {
    delete (window as WindowWithV2Bridge).__WEATHER_V2_TEST_BRIDGE__;
    resetV2Store();
  });

  it("manages all v2 navigation state and independent AI Copilot sidebar toggles", () => {
    const store = useV2Store.getState();

    expect(store.primarySection).toBe("home");
    expect(store.homeSubTab).toBe("overview");
    expect(store.intelligenceSubTab).toBe("lifestyle");
    expect(store.copilotSidebarOpen).toBe(false);

    const sections = [
      "home",
      "ambient",
      "intelligence",
      "time_machine",
      "automation",
      "calendar",
      "travel",
      "settings",
    ] as const;

    for (const sec of sections) {
      useV2Store.getState().setPrimarySection(sec);
      expect(useV2Store.getState().primarySection).toBe(sec);
    }

    useV2Store.getState().setHomeSubTab("radar");
    expect(useV2Store.getState().homeSubTab).toBe("radar");
    useV2Store.getState().setHomeSubTab("alerts");
    expect(useV2Store.getState().homeSubTab).toBe("alerts");

    useV2Store.getState().setIntelligenceSubTab("confidence");
    expect(useV2Store.getState().intelligenceSubTab).toBe("confidence");
    useV2Store.getState().setIntelligenceSubTab("lifestyle");
    expect(useV2Store.getState().intelligenceSubTab).toBe("lifestyle");

    useV2Store.getState().toggleCopilotSidebar();
    expect(useV2Store.getState().copilotSidebarOpen).toBe(true);
    useV2Store.getState().toggleCopilotSidebar();
    expect(useV2Store.getState().copilotSidebarOpen).toBe(false);

    useV2Store.getState().setCopilotSidebarOpen(true);
    expect(useV2Store.getState().copilotSidebarOpen).toBe(true);

    useV2Store.getState().setActiveTravelPlanId(99);
    expect(useV2Store.getState().activeTravelPlanId).toBe(99);
    useV2Store.getState().setActiveTravelPlanId(null);
    expect(useV2Store.getState().activeTravelPlanId).toBeNull();
  });

  it("hydrates state cleanly via window.__WEATHER_V2_TEST_BRIDGE__ and no-ops when absent", () => {
    // Absent bridge is a safe no-op
    useV2Store.getState().hydrateV2Bridge();
    expect(useV2Store.getState().primarySection).toBe("home");
    expect(useV2Store.getState().ambientState).toBeNull();

    const sampleRule: AutomationRule = {
      id: 10,
      name: "降雨提醒",
      description: "测试规则",
      schemaVersion: "2.0",
      ruleVersion: 1,
      enabled: true,
      trigger: { kind: "precipitation_probability", operator: "gte", threshold: 60 },
      conditions: [],
      actions: [{ kind: "windows_notification", title: "雨天提醒", message: "记得带伞" }],
      cooldownMinutes: 60,
      maxRetries: 1,
      createdAt: "2026-12-29T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    };

    const sampleSource: CalendarSource = {
      id: 1,
      name: "本地天气日程",
      provider: "local",
      accessScope: "read_only",
      authStatus: "connected",
      enabled: true,
      dataSource: "calendar_service",
      createdAt: "2026-12-29T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    };

    const samplePlan: TravelPlan = {
      id: 7,
      title: "日本关西之旅",
      notes: "秋季赏枫",
      startDate: "2026-11-01",
      endDate: "2026-11-06",
      status: "planning",
      destinations: [],
      createdAt: "2026-12-29T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    };

    (window as WindowWithV2Bridge).__WEATHER_V2_TEST_BRIDGE__ = {
      primarySection: "automation",
      intelligenceSubTab: "confidence",
      copilotSidebarOpen: true,
      ambientState: makeSampleAmbientState(),
      wallpaperStatus: makeSampleWallpaperStatus(),
      automationRules: [sampleRule],
      calendarSources: [sampleSource],
      travelPlans: [samplePlan],
      activeTravelPlanId: 7,
    };

    useV2Store.getState().hydrateV2Bridge();

    const state = useV2Store.getState();
    expect(state.primarySection).toBe("automation");
    expect(state.intelligenceSubTab).toBe("confidence");
    expect(state.copilotSidebarOpen).toBe(true);
    expect(state.ambientState?.activeTheme.slug).toBe("weather-auto-clear");
    expect(state.wallpaperStatus?.monitorCount).toBe(2);
    expect(state.automationRules).toHaveLength(1);
    expect(state.calendarSources).toHaveLength(1);
    expect(state.travelPlans).toHaveLength(1);
    expect(state.activeTravelPlanId).toBe(7);
  });

  it("deduplicates by eventId and caps pushLiveEvent buffer at 60 events", () => {
    const store = useV2Store.getState();

    const first = makeEvent("evt-1", "WeatherUpdated", 1);
    const second = makeEvent("evt-2", "AmbientThemeChanged", 1);
    store.pushLiveEvent(first);
    store.pushLiveEvent(second);

    expect(useV2Store.getState().recentEvents.map((e) => e.eventId)).toEqual([
      "evt-2",
      "evt-1",
    ]);

    // Pushing an updated event with duplicate eventId moves it to the front without duplicating
    const updatedFirst: WeatherEvent = {
      ...first,
      payload: { tempC: 20.0, updated: true },
    };
    useV2Store.getState().pushLiveEvent(updatedFirst);
    const afterDedup = useV2Store.getState().recentEvents;
    expect(afterDedup).toHaveLength(2);
    expect(afterDedup[0].eventId).toBe("evt-1");
    expect(afterDedup[0].payload).toEqual({ tempC: 20.0, updated: true });
    expect(afterDedup[1].eventId).toBe("evt-2");

    // Push 75 distinct events -> capped strictly at 60 with newest first
    for (let i = 1; i <= 75; i += 1) {
      useV2Store.getState().pushLiveEvent(makeEvent(`bulk-${i}`));
    }
    const capped = useV2Store.getState().recentEvents;
    expect(capped).toHaveLength(60);
    expect(capped[0].eventId).toBe("bulk-75");
    expect(capped[59].eventId).toBe("bulk-16");
    expect(capped.some((e) => e.eventId === "bulk-15")).toBe(false);
  });

  it("safely no-ops all IPC-backed actions outside Tauri runtime without throwing or stranding loading flags", async () => {
    const s = useV2Store.getState();

    await expect(s.loadRecentEvents(20)).resolves.toBeUndefined();
    await expect(s.loadAmbientState(1)).resolves.toBeUndefined();
    await expect(s.selectTheme("weather-rain-slate", false)).resolves.toBeUndefined();
    await expect(s.toggleAutoTheme(true, 1)).resolves.toBeUndefined();
    await expect(s.loadWallpaperStatus()).resolves.toBeUndefined();
    await expect(s.applyDynamicWallpaper(1, null)).resolves.toBeNull();
    await expect(s.pauseDynamicWallpaper(true)).resolves.toBeUndefined();
    await expect(s.restoreOriginalWallpaper()).resolves.toBeUndefined();
    await expect(s.updateWallpaperConfig({ lowPower: true })).resolves.toBeUndefined();
    await expect(
      s.addWallpaperProfile({
        name: "Test",
        mode: "procedural_weather",
        weatherScene: "clear",
      })
    ).resolves.toBeUndefined();
    await expect(s.deleteWallpaperProfile(1)).resolves.toBeUndefined();

    await expect(s.loadLifestyle(1, true)).resolves.toBeUndefined();
    await expect(s.loadCopilotBriefing(1)).resolves.toBeUndefined();
    await expect(s.loadTimeMachineTimeline(1, "2026-12-01", "2026-12-29")).resolves.toBeUndefined();
    await expect(s.loadAnnualWeatherReport(1, 2025)).resolves.toBeNull();

    await expect(s.loadCalendarSources()).resolves.toBeUndefined();
    await expect(
      s.addCalendarSource({ name: "ICS", provider: "ics", sourceUrl: "https://example.com/a.ics" })
    ).resolves.toBeNull();
    await expect(s.syncCalendarSource(1, 1)).resolves.toBeNull();
    await expect(s.revokeCalendarSource(1)).resolves.toBeUndefined();
    await expect(s.deleteCalendarSource(1)).resolves.toBeUndefined();
    await expect(s.importIcsContent("Demo", "BEGIN:VCALENDAR", 1)).resolves.toBeNull();
    await expect(s.loadCalendarEvents("2026-12-01", "2026-12-31", 1)).resolves.toBeUndefined();
    await expect(
      s.addCalendarEvent(
        {
          title: "Meeting",
          startAt: "2026-12-29T09:00:00",
          endAt: "2026-12-29T10:00:00",
          cityId: 1,
        },
        "2026-12-01",
        "2026-12-31"
      )
    ).resolves.toBeUndefined();
    await expect(s.deleteCalendarEvent(1, "2026-12-01", "2026-12-31", 1)).resolves.toBeUndefined();

    await expect(s.loadConfidenceReport(1, true)).resolves.toBeUndefined();
    await expect(s.loadAutomationData()).resolves.toBeUndefined();
    await expect(
      s.saveAutomationRule({
        name: "Test Rule",
        description: "",
        enabled: true,
        trigger: { kind: "temperature", operator: "gte", threshold: 35 },
        conditions: [],
        actions: [{ kind: "expand_widget" }],
        cooldownMinutes: 60,
        maxRetries: 1,
      })
    ).resolves.toBeNull();
    await expect(s.toggleAutomationRule(1, true)).resolves.toBeUndefined();
    await expect(s.deleteAutomationRule(1)).resolves.toBeUndefined();
    await expect(s.testAutomationRule(1, 1)).resolves.toBeNull();

    await expect(s.loadTravelPlans()).resolves.toBeUndefined();
    await expect(
      s.createTravelPlan({
        title: "Trip",
        startDate: "2026-12-30",
        endDate: "2027-01-03",
      })
    ).resolves.toBeNull();
    await expect(s.deleteTravelPlan(1)).resolves.toBeUndefined();
    await expect(
      s.addTravelDestination({
        planId: 1,
        cityName: "Kyoto",
        country: "Japan",
        admin1: "Kyoto",
        latitude: 35.0116,
        longitude: 135.7681,
        timezone: "Asia/Tokyo",
        arrivalDate: "2026-12-30",
        departureDate: "2027-01-03",
      })
    ).resolves.toBeNull();
    await expect(s.deleteTravelDestination(1)).resolves.toBeUndefined();
    await expect(s.refreshTravelPlanWeather(1)).resolves.toBeNull();

    const finalState = useV2Store.getState();
    expect(finalState.ambientLoading).toBe(false);
    expect(finalState.wallpaperLoading).toBe(false);
    expect(finalState.lifestyleLoading).toBe(false);
    expect(finalState.copilotLoading).toBe(false);
    expect(finalState.timelineLoading).toBe(false);
    expect(finalState.annualReportLoading).toBe(false);
    expect(finalState.calendarLoading).toBe(false);
    expect(finalState.confidenceLoading).toBe(false);
    expect(finalState.automationLoading).toBe(false);
    expect(finalState.travelLoading).toBe(false);
    expect(finalState.lifestyleError).toBeNull();
    expect(finalState.timelineError).toBeNull();
    expect(finalState.calendarError).toBeNull();
    expect(finalState.confidenceError).toBeNull();
    expect(finalState.automationError).toBeNull();
    expect(finalState.travelError).toBeNull();
  });
});
