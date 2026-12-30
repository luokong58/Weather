import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  useWeatherStore,
  type WeatherStoreState,
} from "@/stores/useWeatherStore";
import type { City, RadarManifest, WeatherBundle } from "@/types/weather";

interface WindowWithBridge extends Window {
  __WEATHER_TEST_BRIDGE__?: Partial<WeatherStoreState>;
}

const initialSnapshot = useWeatherStore.getState();

function resetStore(): void {
  useWeatherStore.setState({
    initialized: false,
    isTauri: false,
    settings: { ...DEFAULT_SETTINGS },
    windowMode: "compact",
    activeTab: "overview",
    windowFocused: true,
    windowVisible: true,
    cities: [],
    activeCityId: null,
    weatherByCity: {},
    weatherLoading: {},
    weatherError: {},
    radarManifest: null,
    radarLoading: false,
    radarError: null,
    alertsByCity: {},
    alertsLoading: {},
    alertsError: {},
    historyByKey: {},
    historyLoading: false,
    historyError: null,
    aiConfig: {
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      hasApiKey: false,
      temperature: 0.4,
    },
    aiConversations: [],
    activeConversationId: null,
    aiMessages: [],
    aiAsking: false,
    aiError: null,
    toastMessage: null,
  });
}

function makeSampleCity(): City {
  return {
    id: 1,
    name: "Beijing",
    localName: "北京",
    country: "China",
    countryCode: "CN",
    admin1: "Beijing",
    latitude: 39.9042,
    longitude: 116.4074,
    timezone: "Asia/Shanghai",
    isDefault: true,
    sortOrder: 0,
    isAutoLocated: false,
    createdAt: "2026-12-29T00:00:00Z",
    updatedAt: "2026-12-29T00:00:00Z",
  };
}

function makeSampleBundle(city: City): WeatherBundle {
  return {
    city,
    timezone: "Asia/Shanghai",
    utcOffsetSeconds: 28800,
    current: {
      time: "2026-12-29T14:00",
      temperature2m: 4.5,
      apparentTemperature: 1.2,
      relativeHumidity2m: 38,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      weatherCode: 0,
      cloudCover: 10,
      pressureMsl: 1024,
      windSpeed10m: 12.6,
      windDirection10m: 315,
      windGusts10m: 20.0,
      visibility: 18000,
      uvIndex: 2.4,
      isDay: true,
    },
    hourly: [],
    daily: [],
    airQuality: null,
    dataSource: "Open-Meteo",
    fromCache: false,
    isStale: false,
    fetchedAt: "2026-12-29T06:00:00Z",
    warningMessage: null,
  };
}

describe("useWeatherStore", () => {
  beforeEach(() => {
    resetStore();
    delete (window as WindowWithBridge).__WEATHER_TEST_BRIDGE__;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as WindowWithBridge).__WEATHER_TEST_BRIDGE__;
    resetStore();
  });

  it("exposes expected default settings and initial store state", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      language: "zh-CN",
      temperatureUnit: "celsius",
      windSpeedUnit: "kmh",
      autoLocationEnabled: false,
      autoRefreshMinutes: 15,
      widgetSize: "medium",
      widgetOpacity: 0.92,
      alwaysOnTop: true,
      positionLocked: false,
      launchAtStartup: false,
      animationsEnabled: true,
      reduceMotion: false,
      lowPowerMode: false,
      notificationsEnabled: true,
      alertMinSeverity: "Moderate",
      aiBaseUrl: "https://api.openai.com/v1",
      aiModel: "gpt-4o-mini",
      aiTemperature: 0.4,
      windowMode: "compact",
    });

    expect(initialSnapshot.windowMode).toBe("compact");
    expect(initialSnapshot.activeTab).toBe("overview");
    expect(initialSnapshot.windowFocused).toBe(true);
    expect(initialSnapshot.windowVisible).toBe(true);
    expect(initialSnapshot.aiConfig.hasApiKey).toBe(false);
  });

  it("transitions cleanly across compact, expanded, and detail window modes and tabs", async () => {
    const store = useWeatherStore.getState();

    await store.setWindowMode("expanded");
    expect(useWeatherStore.getState().windowMode).toBe("expanded");
    expect(useWeatherStore.getState().activeTab).toBe("overview");

    await store.setWindowMode("detail", "radar");
    expect(useWeatherStore.getState().windowMode).toBe("detail");
    expect(useWeatherStore.getState().activeTab).toBe("radar");

    store.setActiveTab("ai");
    expect(useWeatherStore.getState().activeTab).toBe("ai");

    // Switching mode without targetTab preserves activeTab
    await store.setWindowMode("expanded");
    expect(useWeatherStore.getState().windowMode).toBe("expanded");
    expect(useWeatherStore.getState().activeTab).toBe("ai");

    await store.setWindowMode("compact");
    expect(useWeatherStore.getState().windowMode).toBe("compact");
  });

  it("manages toast lifecycle including manual clear and 4000ms auto-dismiss", () => {
    vi.useFakeTimers();

    useWeatherStore.getState().showToast("已刷新天气数据");
    expect(useWeatherStore.getState().toastMessage).toEqual({
      type: "info",
      text: "已刷新天气数据",
    });

    vi.advanceTimersByTime(3999);
    expect(useWeatherStore.getState().toastMessage).not.toBeNull();

    vi.advanceTimersByTime(1);
    expect(useWeatherStore.getState().toastMessage).toBeNull();

    // New toast replaces old toast and is not prematurely cleared by old timer
    useWeatherStore.getState().showToast("第一条提示", "warning");
    vi.advanceTimersByTime(2500);
    useWeatherStore.getState().showToast("第二条提示", "success");
    vi.advanceTimersByTime(2000); // 4500ms since first, 2000ms since second
    expect(useWeatherStore.getState().toastMessage).toEqual({
      type: "success",
      text: "第二条提示",
    });

    useWeatherStore.getState().clearToast();
    expect(useWeatherStore.getState().toastMessage).toBeNull();
  });

  it("updates window focus and visibility state independently", () => {
    useWeatherStore.getState().setWindowFocusState(false);
    expect(useWeatherStore.getState().windowFocused).toBe(false);
    expect(useWeatherStore.getState().windowVisible).toBe(true);

    useWeatherStore.getState().setWindowFocusState(false, false);
    expect(useWeatherStore.getState().windowFocused).toBe(false);
    expect(useWeatherStore.getState().windowVisible).toBe(false);

    useWeatherStore.getState().setWindowFocusState(true, true);
    expect(useWeatherStore.getState().windowFocused).toBe(true);
    expect(useWeatherStore.getState().windowVisible).toBe(true);
  });

  it("injects browser preview state via window.__WEATHER_TEST_BRIDGE__ during initialize()", async () => {
    const city = makeSampleCity();
    const bundle = makeSampleBundle(city);
    const radarManifest: RadarManifest = {
      provider: "RainViewer",
      attribution: "Weather Radar by RainViewer",
      host: "https://tilecache.rainviewer.com",
      generatedAt: 1766988000,
      maxZoom: 7,
      pastFrames: [
        {
          time: 1766987400,
          path: "/v2/radar/1766987400",
          tileUrlTemplate: "https://tilecache.rainviewer.com/v2/radar/1766987400/256/{z}/{x}/{y}/2/1_1.png",
        },
      ],
      hasNowcast: false,
      freeTierNotice: "RainViewer Free API provides up to 2 hours of past radar frames.",
      fromCache: false,
      fetchedAt: "2026-12-29T06:00:00Z",
    };

    (window as WindowWithBridge).__WEATHER_TEST_BRIDGE__ = {
      cities: [city],
      activeCityId: city.id,
      weatherByCity: { [city.id]: bundle },
      radarManifest,
      windowMode: "expanded",
      activeTab: "forecast",
    };

    await useWeatherStore.getState().initialize();

    const state = useWeatherStore.getState();
    expect(state.initialized).toBe(true);
    expect(state.isTauri).toBe(false);
    expect(state.cities).toHaveLength(1);
    expect(state.activeCityId).toBe(1);
    expect(state.weatherByCity[1]?.current.temperature2m).toBe(4.5);
    expect(state.radarManifest?.attribution).toBe("Weather Radar by RainViewer");
    expect(state.windowMode).toBe("expanded");
    expect(state.activeTab).toBe("forecast");
  });

  it("initializes cleanly without a test bridge in browser mode", async () => {
    await useWeatherStore.getState().initialize();
    const state = useWeatherStore.getState();
    expect(state.initialized).toBe(true);
    expect(state.isTauri).toBe(false);
    expect(state.cities).toEqual([]);
  });

  it("updates settings, selects cities, and warns on desktop-only geolocation in browser mode", async () => {
    await useWeatherStore.getState().updateSettings({
      temperatureUnit: "fahrenheit",
      windSpeedUnit: "mph",
      widgetOpacity: 0.85,
    });

    expect(useWeatherStore.getState().settings.temperatureUnit).toBe("fahrenheit");
    expect(useWeatherStore.getState().settings.windSpeedUnit).toBe("mph");
    expect(useWeatherStore.getState().settings.widgetOpacity).toBe(0.85);

    await useWeatherStore.getState().selectCity(42);
    expect(useWeatherStore.getState().activeCityId).toBe(42);

    const detected = await useWeatherStore.getState().detectAndAddLocation();
    expect(detected).toBeNull();
    expect(useWeatherStore.getState().toastMessage?.type).toBe("warning");
  });
});
