import { expect, test, type Page } from "@playwright/test";
import type { V2StoreState } from "../../src/stores/useV2Store";
import type { WeatherStoreState } from "../../src/stores/useWeatherStore";
import type {
  AmbientState,
  AnnualWeatherReport,
  AutomationExecution,
  AutomationRule,
  CalendarEventItem,
  CalendarSource,
  ConfidenceReport,
  CopilotBriefing,
  LifestyleBundle,
  TimeMachineTimelineResponse,
  TravelPlan,
  WallpaperStatus,
} from "../../src/types/v2";
import type {
  AiConfig,
  City,
  DailyForecastPoint,
  HourlyForecastPoint,
  RadarManifest,
  UserSettings,
  WeatherAlertsResponse,
  WeatherBundle,
} from "../../src/types/weather";

type V1BridgePatch = Partial<
  Pick<
    WeatherStoreState,
    | "settings"
    | "windowMode"
    | "activeTab"
    | "cities"
    | "activeCityId"
    | "weatherByCity"
    | "weatherLoading"
    | "weatherError"
    | "radarManifest"
    | "radarError"
    | "alertsByCity"
    | "alertsError"
    | "aiConfig"
    | "aiConversations"
    | "activeConversationId"
    | "aiMessages"
  >
>;

type V2BridgePatch = Partial<V2StoreState>;

function formatLocalIsoDate(offsetDays = 0): string {
  const dt = new Date();
  dt.setHours(0, 0, 0, 0);
  dt.setDate(dt.getDate() + offsetDays);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const BASE_SETTINGS: UserSettings = {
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
  reduceMotion: true,
  lowPowerMode: false,
  notificationsEnabled: true,
  alertMinSeverity: "Moderate",
  aiBaseUrl: "https://api.openai.com/v1",
  aiModel: "gpt-4o-mini",
  aiTemperature: 0.4,
  windowMode: "detail",
  windowX: null,
  windowY: null,
  windowWidth: null,
  windowHeight: null,
};

const CITY_BEIJING: City = {
  id: 1,
  name: "Beijing",
  localName: "北京",
  country: "中国",
  countryCode: "CN",
  admin1: "Beijing",
  latitude: 39.9042,
  longitude: 116.4074,
  timezone: "Asia/Shanghai",
  isDefault: true,
  sortOrder: 0,
  isAutoLocated: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-29T05:00:00Z",
};

const CITY_NEW_YORK: City = {
  id: 2,
  name: "New York",
  localName: "纽约",
  country: "United States",
  countryCode: "US",
  admin1: "New York",
  latitude: 40.7128,
  longitude: -74.006,
  timezone: "America/New_York",
  isDefault: false,
  sortOrder: 1,
  isAutoLocated: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-29T05:00:00Z",
};

function buildHourly(baseTemp: number, rainy: boolean): HourlyForecastPoint[] {
  const today = formatLocalIsoDate(0);
  const tomorrow = formatLocalIsoDate(1);
  return Array.from({ length: 48 }, (_, idx) => {
    const hour = idx % 24;
    const isoDate = idx < 24 ? today : tomorrow;
    const temp = Number((baseTemp + Math.sin(((hour - 8) / 24) * Math.PI * 2) * 3.5).toFixed(1));
    return {
      time: `${isoDate}T${String(hour).padStart(2, "0")}:00`,
      temperature2m: temp,
      apparentTemperature: Number((temp - 1.5).toFixed(1)),
      precipitationProbability: rainy ? 72 : 12,
      precipitation: rainy ? 1.8 : 0,
      weatherCode: rainy ? 61 : 0,
      windSpeed10m: rainy ? 24.0 : 11.5,
      windDirection10m: 225,
      relativeHumidity2m: rainy ? 78 : 42,
      uvIndex: hour >= 8 && hour <= 16 ? 3.5 : 0,
      visibility: rainy ? 7000 : 18000,
      isDay: hour >= 7 && hour <= 17,
    };
  });
}

function buildDaily(baseMax: number, baseMin: number, rainy: boolean): DailyForecastPoint[] {
  return Array.from({ length: 16 }, (_, idx) => {
    const date = formatLocalIsoDate(idx);
    return {
      date,
      weatherCode: rainy ? (idx % 2 === 0 ? 63 : 61) : idx % 4 === 0 ? 2 : 0,
      temperature2mMax: Number((baseMax + Math.sin(idx * 0.5) * 2).toFixed(1)),
      temperature2mMin: Number((baseMin + Math.cos(idx * 0.5) * 1.5).toFixed(1)),
      sunrise: `${date}T07:32`,
      sunset: `${date}T16:58`,
      uvIndexMax: rainy ? 2.1 : 4.2,
      precipitationSum: rainy ? 8.5 : 0,
      precipitationProbabilityMax: rainy ? 80 : 15,
      windSpeed10mMax: rainy ? 31.0 : 15.0,
      windDirection10mDominant: 225,
    };
  });
}

function createWeatherBundle(city: City, baseTemp: number, rainy: boolean): WeatherBundle {
  const today = formatLocalIsoDate(0);
  return {
    city,
    timezone: city.timezone,
    utcOffsetSeconds: city.id === 1 ? 28800 : -18000,
    current: {
      time: `${today}T14:00`,
      temperature2m: baseTemp,
      apparentTemperature: Number((baseTemp - 1.8).toFixed(1)),
      relativeHumidity2m: rainy ? 78 : 40,
      precipitation: rainy ? 2.8 : 0,
      rain: rainy ? 2.8 : 0,
      showers: 0,
      snowfall: 0,
      weatherCode: rainy ? 63 : 0,
      cloudCover: rainy ? 88 : 12,
      pressureMsl: rainy ? 1005 : 1023,
      windSpeed10m: rainy ? 26.5 : 12.4,
      windDirection10m: 225,
      windGusts10m: rainy ? 42.0 : 19.0,
      visibility: rainy ? 6500 : 18500,
      uvIndex: rainy ? 1.4 : 3.2,
      isDay: true,
    },
    hourly: buildHourly(baseTemp, rainy),
    daily: buildDaily(baseTemp + 3.5, baseTemp - 6.5, rainy),
    airQuality: {
      time: `${today}T14:00`,
      europeanAqi: 34,
      usAqi: 42,
      pm25: 11.2,
      pm10: 21.0,
      carbonMonoxide: 270,
      nitrogenDioxide: 16.5,
      ozone: 48.0,
      uvIndex: 3.2,
      dataSource: "open_meteo_air_quality",
    },
    dataSource: "open_meteo_forecast",
    fromCache: false,
    isStale: false,
    fetchedAt: new Date().toISOString(),
    warningMessage: null,
  };
}

const RADAR_MANIFEST: RadarManifest = {
  provider: "rainviewer",
  attribution: "Weather Radar by RainViewer",
  host: "https://tilecache.rainviewer.com",
  generatedAt: 1766988000,
  maxZoom: 7,
  pastFrames: [1766984400, 1766985000, 1766985600].map((ts) => ({
    time: ts,
    path: `/v2/radar/${ts}`,
    tileUrlTemplate: `https://tilecache.rainviewer.com/v2/radar/${ts}/256/{z}/{x}/{y}/2/1_1.png`,
  })),
  hasNowcast: false,
  freeTierNotice: "RainViewer 免费接口提供过去 2 小时历史雷达帧。",
  fromCache: false,
  fetchedAt: "2026-12-29T06:00:00Z",
};

const ALERTS_BEIJING: WeatherAlertsResponse = {
  cityId: CITY_BEIJING.id,
  supported: false,
  providerName: "暂不支持",
  coverageNotice: "当前地区暂未接入官方气象预警数据源，软件绝不伪造预警。",
  activeAlerts: [],
  resolvedAlerts: [],
  newlyTriggered: [],
  fetchedAt: "2026-12-29T06:00:00Z",
};

const ALERTS_NEW_YORK: WeatherAlertsResponse = {
  cityId: CITY_NEW_YORK.id,
  supported: true,
  providerName: "美国国家气象局 (NWS)",
  coverageNotice: "已接入官方气象预警数据源：美国国家气象局 (NWS)。",
  activeAlerts: [
    {
      id: 101,
      alertUid: "nws-nyc-v2-alert",
      cityId: CITY_NEW_YORK.id,
      provider: "nws",
      severity: "Severe",
      urgency: "Immediate",
      certainty: "Observed",
      event: "Severe Thunderstorm Warning",
      headline: "Severe Thunderstorm Warning for Manhattan",
      description: "Strong wind gusts and heavy downpours expected.",
      instruction: "Seek shelter indoors immediately.",
      areaDesc: "New York County",
      effectiveAt: "2026-12-29T08:30:00-05:00",
      onsetAt: "2026-12-29T08:45:00-05:00",
      expiresAt: "2026-12-29T13:00:00-05:00",
      endsAt: "2026-12-29T13:30:00-05:00",
      sourceUrl: "https://alerts.weather.gov",
      status: "active",
      notifiedAt: null,
      fetchedAt: "2026-12-29T06:00:00Z",
    },
  ],
  resolvedAlerts: [],
  newlyTriggered: [],
  fetchedAt: "2026-12-29T06:00:00Z",
};

const AI_CONFIG: AiConfig = {
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  hasApiKey: false,
  temperature: 0.4,
};

function buildAmbientState(): AmbientState {
  const themes = [
    {
      id: 1,
      slug: "weather-auto-clear",
      name: "晴空蔚蓝",
      category: "weather",
      triggerScene: "clear",
      timePhase: "day",
      gradientCss: "linear-gradient(135deg, #0ea5e9 0%, #2563eb 52%, #1d4ed8 100%)",
      accentColor: "#38bdf8",
      surfaceOpacity: 0.9,
      animationIntensity: "normal",
      isBuiltin: true,
      isActive: true,
      dataSource: "weather_ambient",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    },
    {
      id: 2,
      slug: "weather-sunrise-gold",
      name: "晨曦金辉",
      category: "sunrise",
      triggerScene: "sunrise",
      timePhase: "sunrise",
      gradientCss: "linear-gradient(135deg, #fb923c 0%, #f59e0b 48%, #7c3aed 100%)",
      accentColor: "#fbbf24",
      surfaceOpacity: 0.9,
      animationIntensity: "normal",
      isBuiltin: true,
      isActive: false,
      dataSource: "weather_ambient",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    },
    {
      id: 3,
      slug: "weather-rain-slate",
      name: "烟雨青灰",
      category: "weather",
      triggerScene: "rain",
      timePhase: "any",
      gradientCss: "linear-gradient(135deg, #1e293b 0%, #334155 50%, #0f766e 100%)",
      accentColor: "#2dd4bf",
      surfaceOpacity: 0.92,
      animationIntensity: "normal",
      isBuiltin: true,
      isActive: false,
      dataSource: "weather_ambient",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    },
  ];
  return {
    autoThemeEnabled: true,
    lowPowerMode: false,
    currentTimePhase: "day",
    currentScene: "clear",
    activeTheme: themes[0],
    themes,
    sunriseAt: "2026-12-29T07:32",
    sunsetAt: "2026-12-29T16:58",
    resolvedReason: "当前天气为晴朗（白天），已自动匹配氛围主题「晴空蔚蓝」",
  };
}

function buildWallpaperStatus(): WallpaperStatus {
  return {
    active: true,
    paused: false,
    autoSwitch: true,
    lowPower: false,
    restoreOnExit: true,
    originalWallpaperPath: "C:\\Users\\Demo\\Pictures\\original_desktop.jpg",
    currentAppliedPath: "C:\\Users\\Demo\\AppData\\Roaming\\com.weather.desktop\\wallpapers\\weather_live_clear_day.png",
    activeProfileId: 1,
    lastSceneKey: "clear_day",
    monitorCount: 2,
    renderStrategy:
      "Windows 原生桌面壁纸 API (SystemParametersInfoW) + 独立零常驻渲染引擎",
    profiles: [
      {
        id: 1,
        name: "动态晴空渐变壁纸",
        mode: "procedural_weather",
        weatherScene: "clear",
        imagePath: null,
        fitMode: "fill",
        enabled: true,
        isBuiltin: true,
        dataSource: "wallpaper_manager",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-29T00:00:00Z",
      },
      {
        id: 2,
        name: "雨雪氛围动态壁纸",
        mode: "procedural_weather",
        weatherScene: "rain",
        imagePath: null,
        fitMode: "fill",
        enabled: true,
        isBuiltin: true,
        dataSource: "wallpaper_manager",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-29T00:00:00Z",
      },
    ],
  };
}

function buildLifestyleBundle(): LifestyleBundle {
  const categories = [
    { key: "clothing", title: "穿衣指数 · 偏凉多层", score: 74, level: "适宜" },
    { key: "exercise", title: "运动指数 · 非常适宜", score: 88, level: "非常适宜" },
    { key: "commute", title: "出行指数 · 非常适宜", score: 92, level: "非常适宜" },
    { key: "laundry", title: "洗晒指数 · 非常适宜", score: 86, level: "非常适宜" },
    { key: "photography", title: "摄影指数 · 非常适宜", score: 94, level: "非常适宜" },
    { key: "outdoor", title: "户外活动指数 · 适宜", score: 82, level: "适宜" },
  ];

  return {
    cityId: CITY_BEIJING.id,
    cityName: "北京",
    aiMode: "local_rule_engine",
    computedAt: "2026-12-29T06:00:00Z",
    recommendations: categories.map((cat, idx) => ({
      id: idx + 1,
      cityId: CITY_BEIJING.id,
      category: cat.key,
      score: cat.score,
      level: cat.level,
      title: cat.title,
      summary: `北京当前${cat.title}，各项气象指标表现良好。`,
      tips: ["建议根据昼夜温差灵活增减衣物。", "晴朗时段注意防晒补水。"],
      aiExplanation: null,
      evidence: [
        { metric: "体感温度", value: "3.0°C", impact: "微冷清爽，适合防风外套" },
        { metric: "空气质量", value: "US AQI 42", impact: "空气优良，适合户外活动" },
        { metric: "风速与阵风", value: "12.4 km/h", impact: "风力柔和，出行顺畅" },
      ],
      dataSource: "lifestyle_rule_engine",
      computedAt: "2026-12-29T06:00:00Z",
    })),
  };
}

function buildConfidenceReport(): ConfidenceReport {
  return {
    cityId: CITY_BEIJING.id,
    cityName: "北京",
    dataSources: [
      {
        sourceId: "open_meteo_forecast",
        displayName: "Open-Meteo 主预报",
        modelVersion: "Best Match / Seamless",
        status: "healthy",
        lastSuccessAt: "2026-12-29T06:00:00Z",
        lastAttemptAt: "2026-12-29T06:00:00Z",
        latencyMs: 142,
        dataDelaySeconds: 30,
        lastError: null,
        updatedAt: "2026-12-29T06:00:00Z",
      },
      {
        sourceId: "open_meteo_ensemble",
        displayName: "Open-Meteo 集合预报",
        modelVersion: "DWD ICON Ensemble (40 成员)",
        status: "healthy",
        lastSuccessAt: "2026-12-29T06:00:00Z",
        lastAttemptAt: "2026-12-29T06:00:00Z",
        latencyMs: 215,
        dataDelaySeconds: 120,
        lastError: null,
        updatedAt: "2026-12-29T06:00:00Z",
      },
    ],
    modelVersions: [
      "ECMWF IFS 0.25° (ecmwf_ifs025)",
      "NOAA GFS Seamless (gfs_seamless)",
      "DWD ICON Seamless (icon_seamless)",
      "DWD ICON Ensemble (40 成员)",
    ],
    modelComparison: [
      {
        time: "2026-12-29T12:00",
        ecmwfTemp: 5.0,
        gfsTemp: 5.6,
        iconTemp: 4.8,
        spreadTemp: 0.8,
        ecmwfPrecipProb: 10,
        gfsPrecipProb: 15,
        iconPrecipProb: 10,
      },
      {
        time: "2026-12-29T15:00",
        ecmwfTemp: 6.2,
        gfsTemp: 7.0,
        iconTemp: 6.4,
        spreadTemp: 0.8,
        ecmwfPrecipProb: 5,
        gfsPrecipProb: 10,
        iconPrecipProb: 10,
      },
      {
        time: "2026-12-29T18:00",
        ecmwfTemp: 3.1,
        gfsTemp: 3.9,
        iconTemp: 2.9,
        spreadTemp: 1.0,
        ecmwfPrecipProb: 5,
        gfsPrecipProb: 5,
        iconPrecipProb: 5,
      },
    ],
    avgInterModelSpreadC: 0.87,
    modelAgreementLabel: "多模型高度一致（温差 < 1.2°C）",
    ensembleSpread: [
      { time: "2026-12-29T12:00", p10Temp: 3.8, medianTemp: 5.0, p90Temp: 6.1, stdDevTemp: 0.85, memberCount: 40 },
      { time: "2026-12-29T15:00", p10Temp: 5.1, medianTemp: 6.4, p90Temp: 7.6, stdDevTemp: 0.92, memberCount: 40 },
      { time: "2026-12-29T18:00", p10Temp: 1.8, medianTemp: 3.1, p90Temp: 4.4, stdDevTemp: 0.98, memberCount: 40 },
    ],
    ensembleMemberCount: 40,
    verifications: [
      {
        id: 1,
        cityId: CITY_BEIJING.id,
        modelName: "open_meteo_forecast",
        targetDate: "2026-12-27",
        leadDays: 1,
        predictedTempMax: 6.8,
        observedTempMax: 6.0,
        tempMaxAbsError: 0.8,
        predictedTempMin: -3.2,
        observedTempMin: -3.8,
        tempMinAbsError: 0.6,
        predictedPrecipSum: 0.0,
        observedPrecipSum: 0.0,
        precipAbsError: 0.0,
        observationSource: "open_meteo_historical_reanalysis",
        verifiedAt: "2026-12-29T05:00:00Z",
      },
    ],
    verificationMaeMaxC: 0.8,
    verificationMaeMinC: 0.6,
    verificationSampleCount: 1,
    scientificDisclaimer:
      "科学说明：多模型一致性与集合离散度仅反映不同数值天气模型间的分歧程度，不等同于预报准确率；真实误差需通过历史预报归档与后续观测的持续验证（MAE）逐步评估，本软件绝不伪造置信度评分。",
    generatedAt: "2026-12-29T06:00:00Z",
  };
}

function buildTimelineResponse(): { key: string; value: TimeMachineTimelineResponse } {
  const startDate = formatLocalIsoDate(-29);
  const endDate = formatLocalIsoDate(0);
  const d1 = formatLocalIsoDate(-8);
  const d2 = formatLocalIsoDate(-7);
  const d3 = formatLocalIsoDate(-1);

  return {
    key: `${CITY_BEIJING.id}:${startDate}:${endDate}`,
    value: {
      cityId: CITY_BEIJING.id,
      startDate,
      endDate,
      reanalysisSnapshots: [
        {
          id: 1,
          cityId: CITY_BEIJING.id,
          snapshotDate: d1,
          sourceKind: "historical_reanalysis",
          sourceLabel: "Open-Meteo 历史再分析模型 (Archive/ERA5)",
          tempMax: 6.4,
          tempMin: -3.2,
          tempMean: 1.6,
          precipitationSum: 0.0,
          windSpeedMax: 16.2,
          weatherCode: 0,
          dataSource: "open_meteo_historical_reanalysis",
          recordedAt: `${d1}T00:00:00Z`,
        },
        {
          id: 2,
          cityId: CITY_BEIJING.id,
          snapshotDate: d2,
          sourceKind: "historical_reanalysis",
          sourceLabel: "Open-Meteo 历史再分析模型 (Archive/ERA5)",
          tempMax: 5.1,
          tempMin: -4.0,
          tempMean: 0.5,
          precipitationSum: 1.8,
          windSpeedMax: 21.0,
          weatherCode: 61,
          dataSource: "open_meteo_historical_reanalysis",
          recordedAt: `${d2}T00:00:00Z`,
        },
      ],
      forecastArchiveSnapshots: [
        {
          id: 11,
          cityId: CITY_BEIJING.id,
          snapshotDate: d2,
          sourceKind: "historical_forecast",
          sourceLabel: "历史预报归档记录 (SQLite forecast_runs)",
          tempMax: 5.5,
          tempMin: -3.5,
          tempMean: 1.0,
          precipitationSum: 1.5,
          windSpeedMax: 19.0,
          weatherCode: 61,
          dataSource: "forecast_runs_archive",
          recordedAt: `${d1}T08:00:00Z`,
        },
      ],
      localRecordSnapshots: [
        {
          id: 21,
          cityId: CITY_BEIJING.id,
          snapshotDate: d3,
          sourceKind: "local_record",
          sourceLabel: "本机运行期间实况采集记录 (SQLite weather_records)",
          tempMax: 6.9,
          tempMin: -2.5,
          tempMean: 2.2,
          precipitationSum: 0.0,
          windSpeedMax: 13.5,
          weatherCode: 1,
          dataSource: "local_runtime_cache",
          recordedAt: `${d3}T14:00:00Z`,
        },
      ],
      provenanceNotice:
        "数据溯源说明：时间机严格分列展示三类独立数据源，绝不混用——历史再分析数据、历史预报归档与本机实况记录。",
    },
  };
}

function buildAnnualReport(year: number): AnnualWeatherReport {
  return {
    cityId: CITY_BEIJING.id,
    cityName: "北京",
    year,
    daysAnalyzed: 360,
    avgTempMean: 13.6,
    hottestDay: `${year}-07-18`,
    hottestTemp: 39.2,
    coldestDay: `${year}-01-21`,
    coldestTemp: -13.4,
    wettestDay: `${year}-07-29`,
    wettestPrecipMm: 68.5,
    windiestDay: `${year}-04-12`,
    windiestSpeedKmh: 46.8,
    totalPrecipMm: 584.2,
    sunnyDays: 198,
    cloudyDays: 94,
    rainyDays: 56,
    snowyDays: 12,
    monthlyStats: Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      label: `${idx + 1}月`,
      avgTempMax: Number((18 - Math.cos(((idx + 1) / 12) * Math.PI * 2) * 14).toFixed(1)),
      avgTempMin: Number((7 - Math.cos(((idx + 1) / 12) * Math.PI * 2) * 13).toFixed(1)),
      avgTempMean: Number((12.5 - Math.cos(((idx + 1) / 12) * Math.PI * 2) * 13.5).toFixed(1)),
      totalPrecipMm: idx >= 5 && idx <= 7 ? 130.5 : 18.2,
      rainyDays: idx >= 5 && idx <= 7 ? 12 : 2,
    })),
    wrappedPoster: {
      cityName: "北京",
      year,
      personaTitle: "阳光收藏家",
      personaSubtitle: `${year} 年收获 198 个晴朗日，通透阳光成为这座城市的主旋律`,
      accentGradient: "linear-gradient(135deg, #f59e0b 0%, #f97316 55%, #0284c7 100%)",
      highlights: [
        `极值气温：${year}-07-18 最热达 39.2°C，${year}-01-21 最冷至 -13.4°C`,
        `全年累计降水 584.2 mm，单日最大降水出现在 ${year}-07-29（68.5 mm）`,
        "天气分布（共 360 天）：晴天 198 天、多云/阴雾 94 天、雨天 56 天、雪天 12 天",
        `年均气温 13.6°C，最大日风速出现在 ${year}-04-12（46.8 km/h）`,
      ],
      dataSourceBadge: "Open-Meteo 历史再分析数据",
    },
    dataSource: "open_meteo_historical_reanalysis",
    disclaimer:
      "年度天气报告基于 Open-Meteo 历史气象再分析模型数据（Archive/ERA5）统计生成，非当地地面气象站实测年报。",
    generatedAt: "2026-12-29T06:00:00Z",
  };
}

function buildAutomationData(): {
  rules: AutomationRule[];
  executions: AutomationExecution[];
} {
  return {
    rules: [
      {
        id: 1,
        name: "降雨概率提醒与主题切换",
        description: "降水概率 >= 60% 时推送系统通知并切换雨景主题",
        schemaVersion: "2.0",
        ruleVersion: 2,
        enabled: true,
        trigger: {
          kind: "precipitation_probability",
          operator: "gte",
          threshold: 60,
          valueText: null,
        },
        conditions: [
          {
            kind: "time_window",
            logic: "and",
            startHour: 7,
            endHour: 22,
          },
        ],
        actions: [
          {
            kind: "windows_notification",
            title: "降雨出行提醒",
            message: "未来降水概率较高，请携带雨具。",
          },
          {
            kind: "switch_ambient_theme",
            themeSlug: "weather-rain-slate",
          },
        ],
        cooldownMinutes: 60,
        maxRetries: 2,
        lastTriggeredAt: "2026-12-29T05:10:00Z",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-29T05:10:00Z",
      },
    ],
    executions: [
      {
        id: 10,
        ruleId: 1,
        ruleVersion: 2,
        cityId: CITY_BEIJING.id,
        eventId: "evt-auto-10",
        dedupKey: "rule:1:v2:city:1:trigger:precipitation_probability",
        isTest: true,
        attempt: 1,
        status: "success",
        triggerSummary: "北京未来 6 小时最高降水概率 72%（满足 >= 60%）",
        actionsExecuted: ["windows_notification: 已推送", "switch_ambient_theme: weather-rain-slate"],
        errorMessage: null,
        executedAt: "2026-12-29T05:10:00Z",
      },
    ],
  };
}

function buildCalendarData(): {
  sources: CalendarSource[];
  events: CalendarEventItem[];
} {
  const today = formatLocalIsoDate(0);
  const tomorrow = formatLocalIsoDate(1);
  return {
    sources: [
      {
        id: 1,
        name: "本地天气日程",
        provider: "local",
        sourceUrl: null,
        accessScope: "read_only",
        authStatus: "connected",
        enabled: true,
        lastSyncedAt: null,
        lastError: null,
        dataSource: "calendar_service",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-29T00:00:00Z",
      },
      {
        id: 2,
        name: "Outlook 只读工作日程",
        provider: "outlook",
        sourceUrl: "https://outlook.live.com/owa/calendar/demo/calendar.ics",
        accessScope: "read_only",
        authStatus: "connected",
        enabled: true,
        lastSyncedAt: "2026-12-29T05:30:00Z",
        lastError: null,
        dataSource: "calendar_service",
        createdAt: "2026-12-10T00:00:00Z",
        updatedAt: "2026-12-29T05:30:00Z",
      },
    ],
    events: [
      {
        id: 501,
        sourceId: 1,
        sourceName: "本地天气日程",
        provider: "local",
        externalUid: "local-501",
        title: "奥森公园晨跑训练",
        description: "冬季 10 公里耐力跑",
        location: "奥林匹克森林公园",
        startAt: `${today}T08:00:00`,
        endAt: `${today}T09:30:00`,
        timezone: "Asia/Shanghai",
        allDay: false,
        cityId: CITY_BEIJING.id,
        weatherLink: {
          eventId: 501,
          cityId: CITY_BEIJING.id,
          riskLevel: "low",
          summary: "晴朗微风，空气优良，非常适合晨跑",
          tempExpected: 4.5,
          precipProbability: 10,
          windSpeed: 11.5,
          weatherCode: 0,
          dataSource: "open_meteo_forecast",
          evaluatedAt: "2026-12-29T06:00:00Z",
        },
        dataSource: "calendar_service",
      },
      {
        id: 502,
        sourceId: 2,
        sourceName: "Outlook 只读工作日程",
        provider: "outlook",
        externalUid: "outlook-502",
        title: "客户户外园区调研",
        description: "实地考察光伏储能站点",
        location: "大兴国际机场临空区",
        startAt: `${tomorrow}T14:00:00`,
        endAt: `${tomorrow}T16:30:00`,
        timezone: "Asia/Shanghai",
        allDay: false,
        cityId: CITY_BEIJING.id,
        weatherLink: {
          eventId: 502,
          cityId: CITY_BEIJING.id,
          riskLevel: "medium",
          summary: "午后风力稍强，注意防风保暖",
          tempExpected: 6.0,
          precipProbability: 20,
          windSpeed: 29.0,
          weatherCode: 2,
          dataSource: "open_meteo_forecast",
          evaluatedAt: "2026-12-29T06:00:00Z",
        },
        dataSource: "calendar_service",
      },
    ],
  };
}

function buildTravelPlans(): TravelPlan[] {
  const nearStart = formatLocalIsoDate(2);
  const nearEnd = formatLocalIsoDate(4);
  const farStart = formatLocalIsoDate(50);
  const farEnd = formatLocalIsoDate(52);

  return [
    {
      id: 1,
      title: "双城季节对比行程",
      notes: "同时包含 16 天内实时预报站点与远期历史气候统计站点",
      startDate: nearStart,
      endDate: farEnd,
      status: "planning",
      createdAt: "2026-12-20T00:00:00Z",
      updatedAt: "2026-12-29T06:00:00Z",
      destinations: [
        {
          id: 101,
          planId: 1,
          cityName: "京都",
          country: "日本",
          admin1: "Kyoto",
          latitude: 35.0116,
          longitude: 135.7681,
          timezone: "Asia/Tokyo",
          arrivalDate: nearStart,
          departureDate: nearEnd,
          sortOrder: 0,
          notes: "清水寺与伏见稻荷",
          weather: {
            destinationId: 101,
            dataSource: "open_meteo_forecast_16d",
            isClimateEstimate: false,
            weatherScore: 91,
            avgTempMax: 16.5,
            avgTempMin: 7.2,
            totalPrecipMm: 0.0,
            rainyDays: 0,
            maxWindKmh: 14.0,
            summary: "京都实时 16 天数值预报晴朗温和，极佳出行天气。",
            packing: ["防风夹克与薄针织叠穿衣物", "太阳镜与日常防晒霜"],
            activities: ["非常适合 City Walk 与古都园林漫游"],
            daily: [
              { date: nearStart, tempMax: 16.5, tempMin: 7.0, precipMm: 0, windMax: 12, weatherCode: 0 },
              { date: formatLocalIsoDate(3), tempMax: 17.0, tempMin: 7.5, precipMm: 0, windMax: 14, weatherCode: 1 },
              { date: nearEnd, tempMax: 16.0, tempMin: 7.1, precipMm: 0, windMax: 11, weatherCode: 0 },
            ],
            disclaimer: null,
            evaluatedAt: "2026-12-29T06:00:00Z",
          },
        },
        {
          id: 102,
          planId: 1,
          cityName: "札幌",
          country: "日本",
          admin1: "Hokkaido",
          latitude: 43.0618,
          longitude: 141.3545,
          timezone: "Asia/Tokyo",
          arrivalDate: farStart,
          departureDate: farEnd,
          sortOrder: 1,
          notes: "远期雪国规划",
          weather: {
            destinationId: 102,
            dataSource: "historical_climate_statistical_reference",
            isClimateEstimate: true,
            weatherScore: 68,
            avgTempMax: 2.4,
            avgTempMin: -5.2,
            totalPrecipMm: 14.8,
            rainyDays: 2,
            maxWindKmh: 31.0,
            summary: "札幌远期行程采用近 3 年同期历史气候统计参考均值。",
            packing: ["厚羽绒服、围巾与防滑保暖鞋", "折叠晴雨伞与防风外层"],
            activities: ["建议将室内博物馆与温泉纳入备选方案"],
            daily: [
              { date: farStart, tempMax: 2.5, tempMin: -5.0, precipMm: 6.2, windMax: 31, weatherCode: 73 },
              { date: formatLocalIsoDate(51), tempMax: 2.0, tempMin: -5.5, precipMm: 8.6, windMax: 28, weatherCode: 71 },
              { date: farEnd, tempMax: 2.7, tempMin: -5.1, precipMm: 0.0, windMax: 19, weatherCode: 2 },
            ],
            disclaimer:
              "行程日期超出 16 天可靠数值预报期限，当前展示基于近 3 年同期 Open-Meteo 历史气象再分析统计均值，仅供参考，临近出发前请刷新实时预报。",
            evaluatedAt: "2026-12-29T06:00:00Z",
          },
        },
      ],
    },
  ];
}

function buildCopilotBriefing(): CopilotBriefing {
  return {
    cityId: CITY_BEIJING.id,
    cityName: "北京",
    mode: "local_rule_engine",
    modeLabel: "本地规则引擎模式",
    headline: "北京当前晴朗 4.8°C（体感 3.0°C），昼夜温差 10.0°C，建议分层穿搭。",
    proactiveInsights: [
      {
        id: "temp-swing-1",
        severity: "advisory",
        title: "昼夜温差较大（10.0°C），注意分层穿搭",
        body: "北京今日最低 -1.7°C、最高 8.3°C，早晚出行请携带防风保暖外层。",
        suggestedPrompt: "请结合北京今日昼夜温差给出分层穿衣建议。",
        intent: "clothing",
        dataSource: "open_meteo_forecast",
      },
    ],
    recentLogs: [
      {
        id: 1,
        conversationId: null,
        cityId: CITY_BEIJING.id,
        intent: "summary",
        mode: "local_rule_engine",
        status: "success",
        latencyMs: 12,
        summary: "已基于北京实时天气生成今日简报",
        dataSource: "ai_copilot",
        createdAt: "2026-12-29T05:50:00Z",
      },
    ],
    generatedAt: "2026-12-29T06:00:00Z",
  };
}

function buildBridges(): { v1: V1BridgePatch; v2: V2BridgePatch } {
  const timeline = buildTimelineResponse();
  const automation = buildAutomationData();
  const calendar = buildCalendarData();
  const travelPlans = buildTravelPlans();

  const v1: V1BridgePatch = {
    settings: { ...BASE_SETTINGS },
    windowMode: "detail",
    activeTab: "overview",
    cities: [CITY_BEIJING, CITY_NEW_YORK],
    activeCityId: CITY_BEIJING.id,
    weatherByCity: {
      [CITY_BEIJING.id]: createWeatherBundle(CITY_BEIJING, 4.8, false),
      [CITY_NEW_YORK.id]: createWeatherBundle(CITY_NEW_YORK, 11.4, true),
    },
    weatherLoading: {},
    weatherError: {},
    radarManifest: RADAR_MANIFEST,
    radarError: null,
    alertsByCity: {
      [CITY_BEIJING.id]: ALERTS_BEIJING,
      [CITY_NEW_YORK.id]: ALERTS_NEW_YORK,
    },
    alertsError: {},
    aiConfig: AI_CONFIG,
    aiConversations: [],
    activeConversationId: null,
    aiMessages: [],
  };

  const v2: V2BridgePatch = {
    primarySection: "home",
    homeSubTab: "overview",
    intelligenceSubTab: "lifestyle",
    copilotSidebarOpen: false,
    ambientState: buildAmbientState(),
    wallpaperStatus: buildWallpaperStatus(),
    lifestyleByCity: {
      [CITY_BEIJING.id]: buildLifestyleBundle(),
    },
    copilotBriefingByCity: {
      [CITY_BEIJING.id]: buildCopilotBriefing(),
    },
    timelineByKey: {
      [timeline.key]: timeline.value,
    },
    annualReportByKey: {
      [`${CITY_BEIJING.id}:2026`]: buildAnnualReport(2026),
      [`${CITY_BEIJING.id}:2025`]: buildAnnualReport(2025),
    },
    calendarSources: calendar.sources,
    calendarEvents: calendar.events,
    confidenceByCity: {
      [CITY_BEIJING.id]: buildConfidenceReport(),
    },
    automationRules: automation.rules,
    automationExecutions: automation.executions,
    travelPlans,
    activeTravelPlanId: travelPlans[0].id,
  };

  return { v1, v2 };
}

async function mountV2App(
  page: Page,
  v1Overrides: V1BridgePatch = {},
  v2Overrides: V2BridgePatch = {}
): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  // Abort external vector map & radar tile CDN requests so headless runs stay fast & deterministic
  await page.route(
    /tiles\.openfreemap\.org|basemaps\.cartocdn\.com|tilecache\.rainviewer\.com/,
    (route) => route.abort("failed")
  );

  const { v1, v2 } = buildBridges();
  const payload = {
    v1: { ...v1, ...v1Overrides },
    v2: { ...v2, ...v2Overrides },
  };

  await page.addInitScript(
    (injected: { v1: V1BridgePatch; v2: V2BridgePatch }) => {
      const win = window as unknown as {
        __WEATHER_TEST_BRIDGE__?: V1BridgePatch;
        __WEATHER_V2_TEST_BRIDGE__?: V2BridgePatch;
      };
      win.__WEATHER_TEST_BRIDGE__ = injected.v1;
      win.__WEATHER_V2_TEST_BRIDGE__ = injected.v2;
    },
    payload
  );

  await page.goto("/");
  await expect(page.locator("[data-window-mode='detail']")).toBeVisible();
  return pageErrors;
}

test.describe("Weather v2.0.0 Desktop Environment E2E Suite", () => {
  test("navigates all 8 primary v2.0.0 sections and verifies core feature surfaces with 0 pageerror", async ({
    page,
  }) => {
    const pageErrors = await mountV2App(page);

    const nav = page.getByRole("navigation", { name: /主功能导航|Main navigation/i });
    await expect(nav).toBeVisible();
    const main = page.locator("main");

    // ------------------------------------------------------------------
    // 1. Weather Home (天气主页) & its 5 sub-tabs
    // ------------------------------------------------------------------
    const homeBtn = nav.locator("[data-nav-section='home']");
    await expect(homeBtn).toHaveAttribute("aria-current", "page");
    await expect(main.getByTestId("weather-home-hub")).toBeVisible();
    const subTabs = main.getByTestId("weather-home-subtabs");
    await expect(subTabs.locator("[data-subtab='overview']")).toBeVisible();
    await expect(subTabs.locator("[data-subtab='forecast']")).toBeVisible();
    await expect(subTabs.locator("[data-subtab='radar']")).toBeVisible();
    await expect(subTabs.locator("[data-subtab='alerts']")).toBeVisible();
    await expect(subTabs.locator("[data-subtab='cities']")).toBeVisible();
    await expect(main.getByText("北京").first()).toBeVisible();

    await subTabs.locator("[data-subtab='forecast']").click();
    await expect(main.getByRole("button", { name: /24\s*小时逐小时|24h/i }).first()).toBeVisible();
    await subTabs.locator("[data-subtab='radar']").click();
    await expect(main.getByText(/Weather Radar by RainViewer/i).first()).toBeVisible();
    await subTabs.locator("[data-subtab='overview']").click();

    // ------------------------------------------------------------------
    // 2. Desktop Ambient (桌面感知): Weather Ambient Themes & Dynamic Wallpaper
    // ------------------------------------------------------------------
    await nav.locator("[data-nav-section='ambient']").click();
    await expect(nav.locator("[data-nav-section='ambient']")).toHaveAttribute("aria-current", "page");
    await expect(main.getByText("Weather Ambient · 天气感知主题")).toBeVisible();
    await expect(main.getByText("晴空蔚蓝").first()).toBeVisible();
    await expect(main.getByText("晨曦金辉").first()).toBeVisible();
    await expect(main.getByText("Dynamic Wallpaper · Windows 动态壁纸引擎")).toBeVisible();
    await expect(
      main.getByText("已记录原始壁纸，绝不覆盖原文件，退出自动恢复")
    ).toBeVisible();
    await expect(main.getByText("动态晴空渐变壁纸")).toBeVisible();

    // ------------------------------------------------------------------
    // 3. Intelligence (智能洞察): Lifestyle 6 cards & Confidence Center
    // ------------------------------------------------------------------
    await nav.locator("[data-nav-section='intelligence']").click();
    await expect(nav.locator("[data-nav-section='intelligence']")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(main.getByRole("tab", { name: /生活建议/ })).toHaveAttribute("aria-selected", "true");
    for (const label of ["穿衣指数", "运动指数", "出行指数", "洗晒指数", "摄影指数", "户外活动指数"]) {
      await expect(main.getByText(label).first()).toBeVisible();
    }
    await expect(main.getByText(/可追溯气象依据（3 项）/).first()).toBeVisible();

    // Switch to Confidence sub-tab
    await main.getByRole("tab", { name: /可信度中心/ }).click();
    await expect(main.getByRole("tab", { name: /可信度中心/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(main.getByText(/科学诚信声明/).first()).toBeVisible();
    await expect(main.getByText(/不等同于预报准确率/).first()).toBeVisible();
    await expect(main.getByText("多数值模型差异对比")).toBeVisible();
    await expect(main.getByText("集合预报不确定性区间")).toBeVisible();
    await expect(main.getByText(/历史预报误差验证/)).toBeVisible();

    // ------------------------------------------------------------------
    // 4. Time Machine (时间机器): 3-Source Timeline & Annual Weather Wrapped
    // ------------------------------------------------------------------
    await nav.locator("[data-nav-section='time_machine']").click();
    await expect(nav.locator("[data-nav-section='time_machine']")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(main.getByText("三源数据严格分离溯源声明")).toBeVisible();
    await expect(main.getByText("Open-Meteo 历史再分析模型").first()).toBeVisible();
    await expect(main.getByText("历史预报归档").first()).toBeVisible();
    await expect(main.getByText("本机实况采集记录").first()).toBeVisible();
    await expect(main.getByLabel("时间轴日期滑块")).toBeVisible();

    // Switch to Annual Report & Weather Wrapped tab
    await main.getByRole("tab", { name: /年度天气报告 & Weather Wrapped/ }).click();
    await expect(main.getByText(/WEATHER WRAPPED/i).first()).toBeVisible();
    await expect(main.getByText("阳光收藏家").first()).toBeVisible();
    await expect(main.getByText("Open-Meteo 历史再分析数据").first()).toBeVisible();

    // ------------------------------------------------------------------
    // 5. Automation (天气自动化): Visual Node Editor + Green Allowlist Badge
    // ------------------------------------------------------------------
    await nav.locator("[data-nav-section='automation']").click();
    await expect(nav.locator("[data-nav-section='automation']")).toHaveAttribute(
      "aria-current",
      "page"
    );
    const securityBadge = main.getByTestId("automation-security-badge");
    await expect(securityBadge).toBeVisible();
    await expect(securityBadge).toContainText("白名单安全动作模式 · 禁止任意 Shell/PowerShell 执行");
    await expect(main.getByTestId("node-trigger")).toBeVisible();
    await expect(main.getByTestId("node-condition")).toBeVisible();
    await expect(main.getByTestId("node-action")).toBeVisible();
    await expect(main.getByText("降雨概率提醒与主题切换").first()).toBeVisible();

    // ------------------------------------------------------------------
    // 6. Calendar (天气日历): Month/Week/Day + ICS Modal + Read-Only Connectors
    // ------------------------------------------------------------------
    await nav.locator("[data-nav-section='calendar']").click();
    await expect(nav.locator("[data-nav-section='calendar']")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(main.getByText("奥森公园晨跑训练").first()).toBeVisible();

    // Switch Month -> Week -> Day -> Month
    await main.getByRole("tab", { name: /周视图/ }).click();
    await expect(main.getByRole("tab", { name: /周视图/ })).toHaveAttribute("aria-selected", "true");
    await main.getByRole("tab", { name: /日视图/ }).click();
    await expect(main.getByRole("tab", { name: /日视图/ })).toHaveAttribute("aria-selected", "true");
    await main.getByRole("tab", { name: /月视图/ }).click();

    // Open & close ICS Import Modal/Drawer
    await main.getByRole("button", { name: /导入 ICS/ }).click();
    const icsDialog = page.getByRole("dialog", { name: /导入 ICS 日历文件/ });
    await expect(icsDialog).toBeVisible();
    await expect(icsDialog.getByText(/纯本地 RFC 5545 解析/)).toBeVisible();
    await icsDialog.getByRole("button", { name: "关闭 ICS 导入面板" }).click();
    await expect(icsDialog).toBeHidden();

    // Open & close Read-Only External Calendar Connectors Drawer
    await main.getByRole("button", { name: /外部日历连接器/ }).click();
    const connDialog = page.getByRole("dialog", { name: /外部日历连接器/ });
    await expect(connDialog).toBeVisible();
    await expect(connDialog.getByText("只读权限 (Read-Only · 最小权限)").first()).toBeVisible();
    await expect(connDialog.getByText("Outlook 只读工作日程")).toBeVisible();
    await expect(connDialog.getByRole("button", { name: /撤销授权/ })).toBeVisible();
    await connDialog.getByRole("button", { name: "关闭外部日历连接器面板" }).click();
    await expect(connDialog).toBeHidden();

    // ------------------------------------------------------------------
    // 7. Travel Planner (旅行规划): Map + Destination Cards + Climate Badge
    // ------------------------------------------------------------------
    await nav.locator("[data-nav-section='travel']").click();
    await expect(nav.locator("[data-nav-section='travel']")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(main.getByText("双城季节对比行程").first()).toBeVisible();
    await expect(main.getByText("行程站点天气卡片")).toBeVisible();
    await expect(main.getByText("京都").first()).toBeVisible();
    await expect(main.getByText("札幌").first()).toBeVisible();
    // Both 16-day live forecast badge AND far-future historical climate reference badge
    await expect(main.getByText("16 天实时数值预报").first()).toBeVisible();
    await expect(main.getByText("历史气候统计参考（非实时预报）").first()).toBeVisible();
    await expect(main.getByText(/超出 16 天可靠数值预报期限/).first()).toBeVisible();
    await expect(main.getByText("智能行李准备清单")).toBeVisible();

    // ------------------------------------------------------------------
    // 8. Settings (设置)
    // ------------------------------------------------------------------
    await nav.locator("[data-nav-section='settings']").click();
    await expect(nav.locator("[data-nav-section='settings']")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(main.getByRole("button", { name: /°C 摄氏度/ })).toBeVisible();
    await expect(main.getByRole("button", { name: /°F 华氏度/ })).toBeVisible();
    await expect(main.getByText(/数据管理\s*\(SQLite\)/).first()).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("toggles the independent AI Copilot Sidebar open/closed across sections with 0 pageerror", async ({
    page,
  }) => {
    const pageErrors = await mountV2App(page);

    const toggleBtn = page.getByTestId("toggle-ai-copilot-btn");
    const sidebar = page.getByTestId("ai-copilot-sidebar");

    // Starts closed by default
    await expect(toggleBtn).toBeVisible();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    await expect(sidebar).toBeHidden();

    // Open independent AI Copilot Sidebar
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByText("Weather AI Copilot")).toBeVisible();
    await expect(sidebar.getByText("主动天气建议", { exact: true })).toBeVisible();
    await expect(sidebar.getByText(/昼夜温差较大/).first()).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "今日总结" })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "多城对比" })).toBeVisible();
    await expect(sidebar.getByLabel("向 Weather AI Copilot 提问")).toBeVisible();

    // Remains docked independently while switching primary navigation sections
    const nav = page.getByRole("navigation", { name: /主功能导航|Main navigation/i });
    await nav.locator("[data-nav-section='travel']").click();
    await expect(sidebar).toBeVisible();
    await nav.locator("[data-nav-section='automation']").click();
    await expect(sidebar).toBeVisible();

    // Close via sidebar's close button
    await sidebar.getByRole("button", { name: "关闭 Copilot 侧边栏" }).click();
    await expect(sidebar).toBeHidden();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");

    // Re-open and close via header toggle button
    await toggleBtn.click();
    await expect(sidebar).toBeVisible();
    await toggleBtn.click();
    await expect(sidebar).toBeHidden();

    expect(pageErrors).toEqual([]);
  });
});
