import { create } from "zustand";
import { isTauriRuntime, weatherIpc } from "@/services/ipc";
import type {
  AiAskRequest,
  AiAskResponse,
  AiConfig,
  AiConversation,
  AiMessage,
  City,
  DetailTab,
  HistoricalWeatherResponse,
  NewCityInput,
  RadarManifest,
  UserSettings,
  WeatherAlertsResponse,
  WeatherBundle,
  WindowMode,
} from "@/types/weather";

export const DEFAULT_SETTINGS: UserSettings = {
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
  windowX: null,
  windowY: null,
  windowWidth: null,
  windowHeight: null,
};

export interface WeatherStoreState {
  initialized: boolean;
  isTauri: boolean;
  settings: UserSettings;
  windowMode: WindowMode;
  activeTab: DetailTab;
  windowFocused: boolean;
  windowVisible: boolean;

  cities: City[];
  activeCityId: number | null;
  weatherByCity: Record<number, WeatherBundle>;
  weatherLoading: Record<number, boolean>;
  weatherError: Record<number, string | null>;

  radarManifest: RadarManifest | null;
  radarLoading: boolean;
  radarError: string | null;

  alertsByCity: Record<number, WeatherAlertsResponse>;
  alertsLoading: Record<number, boolean>;
  alertsError: Record<number, string | null>;

  historyByKey: Record<string, HistoricalWeatherResponse>;
  historyLoading: boolean;
  historyError: string | null;

  aiConfig: AiConfig;
  aiConversations: AiConversation[];
  activeConversationId: number | null;
  aiMessages: AiMessage[];
  aiAsking: boolean;
  aiError: string | null;

  toastMessage: { type: "info" | "success" | "warning" | "error"; text: string } | null;

  // Actions
  initialize: () => Promise<void>;
  setWindowMode: (mode: WindowMode, targetTab?: DetailTab) => Promise<void>;
  setActiveTab: (tab: DetailTab) => void;
  setWindowFocusState: (focused: boolean, visible?: boolean) => void;
  showToast: (text: string, type?: "info" | "success" | "warning" | "error") => void;
  clearToast: () => void;

  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  selectCity: (cityId: number) => Promise<void>;
  addCity: (input: NewCityInput) => Promise<City | null>;
  deleteCity: (cityId: number) => Promise<void>;
  setDefaultCity: (cityId: number) => Promise<void>;
  reorderCities: (cityIds: number[]) => Promise<void>;
  detectAndAddLocation: () => Promise<City | null>;

  fetchWeather: (cityId: number, forceRefresh?: boolean) => Promise<WeatherBundle | null>;
  refreshActiveCity: () => Promise<void>;
  fetchRadar: (forceRefresh?: boolean) => Promise<void>;
  fetchAlerts: (cityId: number, forceRefresh?: boolean) => Promise<void>;
  fetchHistory: (
    cityId: number,
    startDate: string,
    endDate: string,
    forceRefresh?: boolean
  ) => Promise<HistoricalWeatherResponse | null>;

  loadAiState: () => Promise<void>;
  selectConversation: (conversationId: number | null) => Promise<void>;
  deleteConversation: (conversationId: number) => Promise<void>;
  askAi: (request: AiAskRequest) => Promise<AiAskResponse | null>;
  refreshAiConfig: () => Promise<void>;
}

function getTargetWindowSize(
  mode: WindowMode,
  widgetSize: UserSettings["widgetSize"]
): { width: number; height: number } {
  if (mode === "compact") {
    switch (widgetSize) {
      case "small":
        return { width: 300, height: 196 };
      case "large":
        return { width: 390, height: 266 };
      case "medium":
      default:
        return { width: 344, height: 236 };
    }
  }
  if (mode === "expanded") {
    return { width: 432, height: 670 };
  }
  return { width: 1040, height: 730 };
}

function extractErrorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return "操作失败，请稍后重试";
}

export const useWeatherStore = create<WeatherStoreState>((set, get) => ({
  initialized: false,
  isTauri: isTauriRuntime(),
  settings: DEFAULT_SETTINGS,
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

  showToast: (text, type = "info") => {
    set({ toastMessage: { type, text } });
    window.setTimeout(() => {
      const current = get().toastMessage;
      if (current && current.text === text) {
        set({ toastMessage: null });
      }
    }, 4000);
  },

  clearToast: () => set({ toastMessage: null }),

  setWindowFocusState: (focused, visible) =>
    set((s) => ({
      windowFocused: focused,
      windowVisible: visible !== undefined ? visible : s.windowVisible,
    })),

  setActiveTab: (tab) => set({ activeTab: tab }),

  initialize: async () => {
    const inTauri = isTauriRuntime();
    set({ isTauri: inTauri });

    if (!inTauri) {
      // Browser-only fallback hook for Playwright / dev preview (never runs in Tauri desktop)
      const bridge = (window as unknown as { __WEATHER_TEST_BRIDGE__?: Partial<WeatherStoreState> }).__WEATHER_TEST_BRIDGE__;
      if (bridge) {
        set({ ...bridge, initialized: true, isTauri: false });
        return;
      }
      set({ initialized: true, isTauri: false });
      return;
    }

    try {
      const [settings, cities, aiConfig] = await Promise.all([
        weatherIpc.getSettings(),
        weatherIpc.listCities(),
        weatherIpc.getAiConfig().catch(() => ({
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          hasApiKey: false,
          temperature: 0.4,
        })),
      ]);

      const defaultCity = cities.find((c) => c.isDefault) ?? cities[0] ?? null;
      const mode: WindowMode =
        settings.windowMode === "expanded" || settings.windowMode === "detail"
          ? settings.windowMode
          : "compact";

      set({
        settings,
        cities,
        activeCityId: defaultCity ? defaultCity.id : null,
        windowMode: mode,
        aiConfig,
        initialized: true,
      });

      if (defaultCity) {
        void get().fetchWeather(defaultCity.id, false);
        void get().fetchAlerts(defaultCity.id, false);
      }
    } catch (err) {
      set({ initialized: true });
      get().showToast(`初始化失败: ${extractErrorMessage(err)}`, "error");
    }
  },

  setWindowMode: async (mode, targetTab) => {
    const prev = get();
    const nextTab = targetTab ?? prev.activeTab;
    set({ windowMode: mode, activeTab: nextTab });

    const { width, height } = getTargetWindowSize(mode, prev.settings.widgetSize);
    if (prev.isTauri) {
      try {
        await weatherIpc.setWindowMode(mode, width, height);
        const updated = { ...get().settings, windowMode: mode };
        set({ settings: updated });
        await weatherIpc.updateSettings(updated);
      } catch (err) {
        get().showToast(`窗口切换失败: ${extractErrorMessage(err)}`, "error");
      }
    }
  },

  updateSettings: async (patch) => {
    const prev = get().settings;
    const next: UserSettings = { ...prev, ...patch };
    set({ settings: next });

    if (!get().isTauri) return;

    try {
      const saved = await weatherIpc.updateSettings(next);
      set({ settings: saved });

      if (patch.alwaysOnTop !== undefined) {
        await weatherIpc.setAlwaysOnTop(patch.alwaysOnTop);
      }
      if (patch.positionLocked !== undefined) {
        await weatherIpc.setPositionLocked(patch.positionLocked);
      }
      if (patch.launchAtStartup !== undefined) {
        await weatherIpc.setAutostart(patch.launchAtStartup);
      }
      if (patch.widgetSize !== undefined && get().windowMode === "compact") {
        const { width, height } = getTargetWindowSize("compact", patch.widgetSize);
        await weatherIpc.setWindowMode("compact", width, height);
      }
    } catch (err) {
      set({ settings: prev });
      get().showToast(`保存设置失败: ${extractErrorMessage(err)}`, "error");
    }
  },

  selectCity: async (cityId) => {
    set({ activeCityId: cityId });
    if (!get().isTauri) return;
    await get().fetchWeather(cityId, false);
    void get().fetchAlerts(cityId, false);
  },

  addCity: async (input) => {
    if (!get().isTauri) return null;
    try {
      const city = await weatherIpc.addCity(input);
      const cities = await weatherIpc.listCities();
      set({ cities, activeCityId: city.id });
      await get().fetchWeather(city.id, true);
      void get().fetchAlerts(city.id, true);
      get().showToast(`已添加城市：${city.localName || city.name}`, "success");
      return city;
    } catch (err) {
      get().showToast(`添加城市失败: ${extractErrorMessage(err)}`, "error");
      return null;
    }
  },

  deleteCity: async (cityId) => {
    if (!get().isTauri) return;
    try {
      await weatherIpc.deleteCity(cityId);
      const cities = await weatherIpc.listCities();
      const activeStillExists = cities.some((c) => c.id === get().activeCityId);
      const nextActive = activeStillExists
        ? get().activeCityId
        : (cities.find((c) => c.isDefault)?.id ?? cities[0]?.id ?? null);
      set({ cities, activeCityId: nextActive });
      if (nextActive && !get().weatherByCity[nextActive]) {
        void get().fetchWeather(nextActive, false);
      }
      get().showToast("已删除城市", "info");
    } catch (err) {
      get().showToast(`删除城市失败: ${extractErrorMessage(err)}`, "error");
    }
  },

  setDefaultCity: async (cityId) => {
    if (!get().isTauri) return;
    try {
      const cities = await weatherIpc.setDefaultCity(cityId);
      set({ cities, activeCityId: cityId });
      get().showToast("已设为默认城市", "success");
    } catch (err) {
      get().showToast(`设置默认城市失败: ${extractErrorMessage(err)}`, "error");
    }
  },

  reorderCities: async (cityIds) => {
    if (!get().isTauri) return;
    try {
      const cities = await weatherIpc.reorderCities(cityIds);
      set({ cities });
    } catch (err) {
      get().showToast(`城市排序失败: ${extractErrorMessage(err)}`, "error");
    }
  },

  detectAndAddLocation: async () => {
    if (!get().isTauri) {
      get().showToast("自动定位仅在 Windows 桌面客户端可用", "warning");
      return null;
    }
    try {
      const loc = await weatherIpc.detectCurrentLocation();
      const city = await get().addCity({
        name: loc.cityName,
        localName: loc.cityName,
        country: loc.country,
        countryCode: loc.countryCode,
        admin1: loc.admin1,
        latitude: loc.latitude,
        longitude: loc.longitude,
        timezone: loc.timezone || "auto",
        isDefault: get().cities.length === 0,
        isAutoLocated: true,
      });
      return city;
    } catch (err) {
      get().showToast(`自动定位失败：${extractErrorMessage(err)}`, "error");
      return null;
    }
  },

  fetchWeather: async (cityId, forceRefresh = false) => {
    if (!get().isTauri) return get().weatherByCity[cityId] ?? null;

    set((s) => ({
      weatherLoading: { ...s.weatherLoading, [cityId]: true },
      weatherError: { ...s.weatherError, [cityId]: null },
    }));

    try {
      const bundle = await weatherIpc.getWeatherForCity(cityId, forceRefresh);
      set((s) => ({
        weatherByCity: { ...s.weatherByCity, [cityId]: bundle },
        weatherLoading: { ...s.weatherLoading, [cityId]: false },
        weatherError: { ...s.weatherError, [cityId]: null },
      }));
      if (bundle.warningMessage) {
        get().showToast(bundle.warningMessage, "warning");
      }
      return bundle;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set((s) => ({
        weatherLoading: { ...s.weatherLoading, [cityId]: false },
        weatherError: { ...s.weatherError, [cityId]: msg },
      }));
      return null;
    }
  },

  refreshActiveCity: async () => {
    const cityId = get().activeCityId;
    if (!cityId) return;
    await Promise.all([
      get().fetchWeather(cityId, true),
      get().fetchAlerts(cityId, true),
    ]);
  },

  fetchRadar: async (forceRefresh = false) => {
    if (!get().isTauri) return;
    set({ radarLoading: true, radarError: null });
    try {
      const manifest = await weatherIpc.getRadarManifest(forceRefresh);
      set({ radarManifest: manifest, radarLoading: false, radarError: null });
    } catch (err) {
      set({ radarLoading: false, radarError: extractErrorMessage(err) });
    }
  },

  fetchAlerts: async (cityId, forceRefresh = false) => {
    if (!get().isTauri) return;
    set((s) => ({
      alertsLoading: { ...s.alertsLoading, [cityId]: true },
      alertsError: { ...s.alertsError, [cityId]: null },
    }));
    try {
      const resp = await weatherIpc.getAlertsForCity(cityId, forceRefresh);
      set((s) => ({
        alertsByCity: { ...s.alertsByCity, [cityId]: resp },
        alertsLoading: { ...s.alertsLoading, [cityId]: false },
      }));
    } catch (err) {
      set((s) => ({
        alertsLoading: { ...s.alertsLoading, [cityId]: false },
        alertsError: { ...s.alertsError, [cityId]: extractErrorMessage(err) },
      }));
    }
  },

  fetchHistory: async (cityId, startDate, endDate, forceRefresh = false) => {
    if (!get().isTauri) return null;
    const key = `${cityId}:${startDate}:${endDate}`;
    set({ historyLoading: true, historyError: null });
    try {
      const resp = await weatherIpc.getHistoricalWeather(
        cityId,
        startDate,
        endDate,
        forceRefresh
      );
      set((s) => ({
        historyByKey: { ...s.historyByKey, [key]: resp },
        historyLoading: false,
      }));
      return resp;
    } catch (err) {
      set({ historyLoading: false, historyError: extractErrorMessage(err) });
      return null;
    }
  },

  loadAiState: async () => {
    if (!get().isTauri) return;
    try {
      const [aiConfig, conversations] = await Promise.all([
        weatherIpc.getAiConfig(),
        weatherIpc.listAiConversations(),
      ]);
      set({ aiConfig, aiConversations: conversations });
      if (conversations.length > 0 && !get().activeConversationId) {
        await get().selectConversation(conversations[0].id);
      }
    } catch (err) {
      set({ aiError: extractErrorMessage(err) });
    }
  },

  refreshAiConfig: async () => {
    if (!get().isTauri) return;
    try {
      const aiConfig = await weatherIpc.getAiConfig();
      set({ aiConfig });
    } catch (err) {
      get().showToast(`读取 AI 配置失败: ${extractErrorMessage(err)}`, "error");
    }
  },

  selectConversation: async (conversationId) => {
    set({ activeConversationId: conversationId });
    if (!conversationId || !get().isTauri) {
      set({ aiMessages: [] });
      return;
    }
    try {
      const messages = await weatherIpc.getAiMessages(conversationId);
      set({ aiMessages: messages });
    } catch (err) {
      set({ aiError: extractErrorMessage(err) });
    }
  },

  deleteConversation: async (conversationId) => {
    if (!get().isTauri) return;
    try {
      await weatherIpc.deleteAiConversation(conversationId);
      const conversations = await weatherIpc.listAiConversations();
      const nextId =
        get().activeConversationId === conversationId
          ? (conversations[0]?.id ?? null)
          : get().activeConversationId;
      set({ aiConversations: conversations, activeConversationId: nextId });
      if (nextId) {
        const messages = await weatherIpc.getAiMessages(nextId);
        set({ aiMessages: messages });
      } else {
        set({ aiMessages: [] });
      }
    } catch (err) {
      get().showToast(`删除对话失败: ${extractErrorMessage(err)}`, "error");
    }
  },

  askAi: async (request) => {
    if (!get().isTauri) return null;
    set({ aiAsking: true, aiError: null });
    try {
      const resp = await weatherIpc.askAiAssistant(request);
      const conversations = await weatherIpc.listAiConversations();
      const messages = await weatherIpc.getAiMessages(resp.conversationId);
      set({
        aiConversations: conversations,
        activeConversationId: resp.conversationId,
        aiMessages: messages,
        aiAsking: false,
      });
      if (resp.fallbackReason) {
        get().showToast(resp.fallbackReason, "warning");
      }
      return resp;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ aiAsking: false, aiError: msg });
      get().showToast(`AI 助手请求失败: ${msg}`, "error");
      return null;
    }
  },
}));
