import { expect, test, type Page } from "@playwright/test";
import type { WeatherStoreState } from "../../src/stores/useWeatherStore";
import type {
  AiConfig,
  City,
  DailyForecastPoint,
  HistoricalWeatherDay,
  HistoricalWeatherResponse,
  HourlyForecastPoint,
  LocalWeatherRecord,
  RadarManifest,
  UserSettings,
  WeatherAlertsResponse,
  WeatherBundle,
} from "../../src/types/weather";

type BridgePatch = Partial<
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
    | "historyByKey"
    | "aiConfig"
    | "aiConversations"
    | "activeConversationId"
    | "aiMessages"
  >
>;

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
  windowMode: "compact",
  windowX: null,
  windowY: null,
  windowWidth: null,
  windowHeight: null,
};

const CITY_BEIJING: City = {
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
  createdAt: "2026-12-20T00:00:00Z",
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
  createdAt: "2026-12-20T00:00:00Z",
  updatedAt: "2026-12-29T05:00:00Z",
};

function buildHourlyForecast(
  baseTemp: number,
  rainy: boolean
): HourlyForecastPoint[] {
  const points: HourlyForecastPoint[] = [];
  const startDay = 29;
  const startHour = 14;

  for (let i = 0; i < 48; i++) {
    const totalHours = startHour + i;
    const dayOffset = Math.floor(totalHours / 24);
    const hour = totalHours % 24;
    const dayNum = startDay + dayOffset;
    const isoDate =
      dayNum <= 31
        ? `2026-12-${String(dayNum).padStart(2, "0")}`
        : `2027-01-${String(dayNum - 31).padStart(2, "0")}`;
    const time = `${isoDate}T${String(hour).padStart(2, "0")}:00`;
    const isDay = hour >= 7 && hour <= 17;
    const diurnalShift = Math.sin(((hour - 8) / 24) * Math.PI * 2) * 3.5;
    const temp = Number((baseTemp + diurnalShift).toFixed(1));

    points.push({
      time,
      temperature2m: temp,
      apparentTemperature: Number((temp - 2.1).toFixed(1)),
      precipitationProbability: rainy ? 65 + (i % 4) * 8 : i % 6 === 0 ? 15 : 5,
      precipitation: rainy ? Number((1.4 + (i % 3) * 0.8).toFixed(1)) : 0,
      weatherCode: rainy ? (i % 3 === 0 ? 63 : 61) : i % 5 === 0 ? 2 : 0,
      windSpeed10m: Number(((rainy ? 24 : 11) + (i % 5) * 1.6).toFixed(1)),
      windDirection10m: (rainy ? 225 : 315) + (i % 3) * 10,
      relativeHumidity2m: rainy ? 78 : 40 + (i % 10),
      uvIndex: isDay ? Number((rainy ? 1.5 : 3.2).toFixed(1)) : 0,
      visibility: rainy ? 6500 : 18500,
      isDay,
    });
  }

  return points;
}

function buildDailyForecast(
  baseMax: number,
  baseMin: number,
  rainy: boolean
): DailyForecastPoint[] {
  const days: DailyForecastPoint[] = [];
  const startUtc = Date.UTC(2026, 11, 29);

  for (let i = 0; i < 16; i++) {
    const dt = new Date(startUtc + i * 86_400_000);
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    const date = `${yyyy}-${mm}-${dd}`;

    const wave = Math.sin(i * 0.55) * 2.4;
    const max = Number((baseMax + wave).toFixed(1));
    const min = Number((baseMin + wave * 0.8).toFixed(1));
    const code = rainy
      ? i === 0
        ? 63
        : i % 3 === 0
          ? 61
          : 2
      : i === 0
        ? 0
        : i % 4 === 0
          ? 2
          : i % 5 === 0
            ? 3
            : 1;

    days.push({
      date,
      weatherCode: code,
      temperature2mMax: max,
      temperature2mMin: min,
      sunrise: `${date}T07:32`,
      sunset: `${date}T16:58`,
      uvIndexMax: rainy ? 2.1 : 3.8,
      precipitationSum: rainy ? Number((8.4 - (i % 4) * 1.5).toFixed(1)) : i % 5 === 0 ? 0.6 : 0,
      precipitationProbabilityMax: rainy ? 82 : i % 5 === 0 ? 25 : 10,
      windSpeed10mMax: rainy ? 34.5 : 16.2,
      windDirection10mDominant: rainy ? 225 : 315,
    });
  }

  return days;
}

const BUNDLE_BEIJING: WeatherBundle = {
  city: CITY_BEIJING,
  timezone: "Asia/Shanghai",
  utcOffsetSeconds: 28800,
  current: {
    time: "2026-12-29T14:00",
    temperature2m: 4.8,
    apparentTemperature: 1.5,
    relativeHumidity2m: 38,
    precipitation: 0,
    rain: 0,
    showers: 0,
    snowfall: 0,
    weatherCode: 0,
    cloudCover: 8,
    pressureMsl: 1024,
    windSpeed10m: 12.6,
    windDirection10m: 315,
    windGusts10m: 20.5,
    visibility: 18500,
    uvIndex: 2.8,
    isDay: true,
  },
  hourly: buildHourlyForecast(4.5, false),
  daily: buildDailyForecast(7.2, -3.1, false),
  airQuality: {
    time: "2026-12-29T14:00",
    europeanAqi: 36,
    usAqi: 42,
    pm25: 10.4,
    pm10: 21.8,
    carbonMonoxide: 260,
    nitrogenDioxide: 18.2,
    ozone: 52.0,
    uvIndex: 2.8,
    dataSource: "Open-Meteo Air Quality",
  },
  dataSource: "Open-Meteo",
  fromCache: false,
  isStale: false,
  fetchedAt: "2026-12-29T06:00:00Z",
  warningMessage: null,
};

const BUNDLE_NEW_YORK: WeatherBundle = {
  city: CITY_NEW_YORK,
  timezone: "America/New_York",
  utcOffsetSeconds: -18000,
  current: {
    time: "2026-12-29T09:00",
    temperature2m: 11.4,
    apparentTemperature: 9.2,
    relativeHumidity2m: 78,
    precipitation: 3.4,
    rain: 3.4,
    showers: 0,
    snowfall: 0,
    weatherCode: 63,
    cloudCover: 92,
    pressureMsl: 1004,
    windSpeed10m: 28.4,
    windDirection10m: 225,
    windGusts10m: 46.0,
    visibility: 6200,
    uvIndex: 1.2,
    isDay: true,
  },
  hourly: buildHourlyForecast(11.0, true),
  daily: buildDailyForecast(13.8, 5.1, true),
  airQuality: {
    time: "2026-12-29T09:00",
    europeanAqi: 48,
    usAqi: 58,
    pm25: 15.6,
    pm10: 28.0,
    carbonMonoxide: 310,
    nitrogenDioxide: 26.4,
    ozone: 38.5,
    uvIndex: 1.2,
    dataSource: "Open-Meteo Air Quality",
  },
  dataSource: "Open-Meteo",
  fromCache: false,
  isStale: false,
  fetchedAt: "2026-12-29T06:00:00Z",
  warningMessage: null,
};

const ALERTS_BEIJING: WeatherAlertsResponse = {
  cityId: CITY_BEIJING.id,
  supported: false,
  providerName: "暂不支持",
  coverageNotice:
    "当前地区暂未接入官方气象预警数据源（当前已接入：美国国家气象局 NWS；架构已预留 CMA / MeteoAlarm / JMA 扩展接口）。软件不会伪造任何预警信息。",
  activeAlerts: [],
  resolvedAlerts: [],
  newlyTriggered: [],
  fetchedAt: "2026-12-29T06:00:00Z",
};

const ALERTS_NEW_YORK: WeatherAlertsResponse = {
  cityId: CITY_NEW_YORK.id,
  supported: true,
  providerName: "美国国家气象局 (NWS)",
  coverageNotice:
    "已接入官方气象预警数据源：美国国家气象局 (NWS)（仅展示官方实时生效预警，空列表表示当前无生效预警）。",
  activeAlerts: [
    {
      id: 101,
      alertUid: "urn:oid:2.49.0.1.840.0.nyc.severe.1",
      cityId: CITY_NEW_YORK.id,
      provider: "nws",
      severity: "Severe",
      urgency: "Immediate",
      certainty: "Observed",
      event: "Severe Thunderstorm Warning",
      headline: "Severe Thunderstorm Warning issued for New York County",
      description:
        "60 mph wind gusts and quarter size hail expected across Manhattan and Brooklyn.",
      instruction:
        "Move to an interior room on the lowest floor of a sturdy building.",
      areaDesc: "New York County; Kings County",
      effectiveAt: "2026-12-29T08:30:00-05:00",
      onsetAt: "2026-12-29T08:45:00-05:00",
      expiresAt: "2026-12-29T13:00:00-05:00",
      endsAt: "2026-12-29T13:30:00-05:00",
      sourceUrl: "https://alerts.weather.gov",
      status: "active",
      notifiedAt: "2026-12-29T08:31:00Z",
      fetchedAt: "2026-12-29T06:00:00Z",
    },
  ],
  resolvedAlerts: [
    {
      id: 100,
      alertUid: "urn:oid:2.49.0.1.840.0.nyc.minor.0",
      cityId: CITY_NEW_YORK.id,
      provider: "nws",
      severity: "Minor",
      urgency: "Past",
      certainty: "Observed",
      event: "Wind Advisory",
      headline: "Wind Advisory expired for Manhattan",
      description: "Previous gusty winds have subsided.",
      instruction: null,
      areaDesc: "New York County",
      effectiveAt: "2026-12-28T06:00:00-05:00",
      onsetAt: "2026-12-28T06:00:00-05:00",
      expiresAt: "2026-12-28T18:00:00-05:00",
      endsAt: "2026-12-28T18:00:00-05:00",
      sourceUrl: "https://alerts.weather.gov",
      status: "resolved",
      notifiedAt: null,
      fetchedAt: "2026-12-29T06:00:00Z",
    },
  ],
  newlyTriggered: [],
  fetchedAt: "2026-12-29T06:00:00Z",
};

const RADAR_MANIFEST: RadarManifest = {
  provider: "rainviewer",
  attribution: "Weather Radar by RainViewer",
  host: "https://tilecache.rainviewer.com",
  generatedAt: 1766988000,
  maxZoom: 7,
  pastFrames: [
    1766984400, 1766985000, 1766985600, 1766986200, 1766986800, 1766987400,
  ].map((ts) => ({
    time: ts,
    path: `/v2/radar/${ts}`,
    tileUrlTemplate: `https://tilecache.rainviewer.com/v2/radar/${ts}/256/{z}/{x}/{y}/2/1_1.png`,
  })),
  hasNowcast: false,
  freeTierNotice:
    "RainViewer 免费公开接口仅提供过去约 2 小时的历史雷达帧，最大缩放级别为 7，不提供未来雷达预测。",
  fromCache: false,
  fetchedAt: "2026-12-29T06:00:00Z",
};

const AI_CONFIG_LOCAL: AiConfig = {
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  hasApiKey: false,
  temperature: 0.4,
};

function buildHistoryDays(count: number, baseHigh: number, baseLow: number): HistoricalWeatherDay[] {
  const result: HistoricalWeatherDay[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let i = count; i >= 1; i--) {
    const d = new Date(today.getTime() - i * 86_400_000);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const high = Number((baseHigh + Math.sin(i * 0.6) * 2.5).toFixed(1));
    const low = Number((baseLow + Math.cos(i * 0.6) * 2.0).toFixed(1));
    const mean = Number(((high + low) / 2).toFixed(1));

    result.push({
      date: `${yyyy}-${mm}-${dd}`,
      tempMax: high,
      tempMin: low,
      tempMean: mean,
      precipitationSum: i % 4 === 0 ? 4.2 : 0,
      rainSum: i % 4 === 0 ? 4.2 : 0,
      snowfallSum: 0,
      windSpeedMax: Number((14.5 + (i % 5) * 2.3).toFixed(1)),
      weatherCode: i % 4 === 0 ? 61 : 1,
      sunrise: `${yyyy}-${mm}-${dd}T07:30`,
      sunset: `${yyyy}-${mm}-${dd}T16:55`,
      dataSource: "Open-Meteo Historical Weather (ERA5)",
    });
  }

  return result;
}

function buildLocalRecords(cityId: number, baseTemp: number): LocalWeatherRecord[] {
  const now = Date.now();
  return Array.from({ length: 5 }, (_, idx) => {
    const dt = new Date(now - (5 - idx) * 3_600_000);
    return {
      id: cityId * 100 + idx + 1,
      cityId,
      recordedAt: dt.toISOString(),
      temperature: Number((baseTemp + idx * 0.4).toFixed(1)),
      apparentTemperature: Number((baseTemp + idx * 0.3 - 1.5).toFixed(1)),
      humidity: 42 + idx * 3,
      precipitation: 0,
      windSpeed: 12.4 + idx,
      pressure: 1022 - idx,
      weatherCode: 0,
      dataSource: "Local SQLite Observation",
    };
  });
}

function formatLocalIsoDate(daysAgo: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function buildHistoryMap(): Record<string, HistoricalWeatherResponse> {
  const map: Record<string, HistoricalWeatherResponse> = {};
  const citySpecs = [
    { cityId: CITY_BEIJING.id, high: 6.5, low: -3.5, baseTemp: 4.0 },
    { cityId: CITY_NEW_YORK.id, high: 12.5, low: 4.5, baseTemp: 10.0 },
  ];

  // Populate common default window offsets (including Open-Meteo 5-day archive delay)
  const ranges: Array<[number, number]> = [
    [11, 5],
    [34, 5],
    [5, 5],
    [7, 1],
    [8, 1],
    [6, 0],
    [7, 0],
    [14, 1],
    [30, 1],
  ];

  for (const spec of citySpecs) {
    const allDays = buildHistoryDays(32, spec.high, spec.low);
    const localRecords = buildLocalRecords(spec.cityId, spec.baseTemp);

    for (const [startAgo, endAgo] of ranges) {
      const startDate = formatLocalIsoDate(startAgo);
      const endDate = formatLocalIsoDate(endAgo);
      const filtered = allDays.filter(
        (day) => day.date >= startDate && day.date <= endDate
      );
      const key = `${spec.cityId}:${startDate}:${endDate}`;
      map[key] = {
        cityId: spec.cityId,
        startDate,
        endDate,
        historicalDays: filtered.length > 0 ? filtered : allDays.slice(-7),
        localRecords,
        historicalSourceLabel: "Open-Meteo ERA5 历史再分析数据",
        localRecordsSourceLabel: "本机采样记录 (SQLite 本地观测)",
        disclaimer:
          "历史天气数据来自 Open-Meteo ERA5 再分析网格模型，本机记录为客户端运行期间定时采样的本地观测快照。",
        fromCache: false,
      };
    }
  }

  return map;
}

function createDefaultBridge(overrides: BridgePatch = {}): BridgePatch {
  return {
    settings: { ...BASE_SETTINGS },
    windowMode: "compact",
    activeTab: "overview",
    cities: [CITY_BEIJING, CITY_NEW_YORK],
    activeCityId: CITY_BEIJING.id,
    weatherByCity: {
      [CITY_BEIJING.id]: BUNDLE_BEIJING,
      [CITY_NEW_YORK.id]: BUNDLE_NEW_YORK,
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
    historyByKey: buildHistoryMap(),
    aiConfig: AI_CONFIG_LOCAL,
    aiConversations: [],
    activeConversationId: null,
    aiMessages: [],
    ...overrides,
  };
}

async function mountWithBridge(
  page: Page,
  bridge: BridgePatch
): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  // Prevent external map/tile CDN requests from stalling headless offline runs;
  // WeatherRadarMap cleanly falls back to its built-in offline dark style.
  await page.route(
    /tiles\.openfreemap\.org|basemaps\.cartocdn\.com|tilecache\.rainviewer\.com/,
    (route) => route.abort("failed")
  );

  await page.addInitScript((injected: BridgePatch) => {
    (window as unknown as { __WEATHER_TEST_BRIDGE__?: BridgePatch }).__WEATHER_TEST_BRIDGE__ =
      injected;
  }, bridge);

  await page.goto("/");
  await expect(page.locator("[data-window-mode]")).toBeVisible();
  return pageErrors;
}

test.describe("Weather v1.0.0 Desktop UI Suite", () => {
  test("renders Compact widget (city, temp, H/L, weather desc) and expands on click", async ({
    page,
  }) => {
    const errors = await mountWithBridge(
      page,
      createDefaultBridge({ windowMode: "compact", activeCityId: CITY_BEIJING.id })
    );

    const shell = page.locator("[data-window-mode]");
    await expect(shell).toHaveAttribute("data-window-mode", "compact");
    await expect(page.getByTestId("compact-widget")).toBeVisible();

    // City name, current rounded temp (4.8 -> 5°), weather desc ("晴朗"), and H/L (7° / -3°)
    await expect(page.getByText("北京").first()).toBeVisible();
    await expect(page.getByText(/5°/).first()).toBeVisible();
    await expect(page.getByText("晴朗").first()).toBeVisible();
    await expect(page.getByText(/最高\s*7°/).first()).toBeVisible();
    await expect(page.getByText(/最低\s*-3°/).first()).toBeVisible();

    // Left-click non-interactive compact widget surface to expand
    await page.getByText(/5°/).first().click();
    await expect(shell).toHaveAttribute("data-window-mode", "expanded");
    await expect(page.getByTestId("expanded-widget")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("renders Expanded widget (hourly strip, 7-day forecast, alert banner, quick nav)", async ({
    page,
  }) => {
    const errors = await mountWithBridge(
      page,
      createDefaultBridge({
        windowMode: "expanded",
        activeCityId: CITY_NEW_YORK.id,
      })
    );

    const shell = page.locator("[data-window-mode]");
    await expect(shell).toHaveAttribute("data-window-mode", "expanded");
    await expect(page.getByTestId("expanded-widget")).toBeVisible();

    // City header & active condition
    await expect(page.getByText("纽约").first()).toBeVisible();
    await expect(page.getByText(/11°/).first()).toBeVisible();
    await expect(page.getByText("中雨").first()).toBeVisible();

    // Active NWS alert banner for New York
    await expect(
      page.getByText(/Severe Thunderstorm Warning/i).first()
    ).toBeVisible();

    // Hourly forecast strip timestamps
    await expect(page.getByText("逐小时预报").first()).toBeVisible();
    await expect(page.getByText("现在").first()).toBeVisible();
    await expect(page.getByText("15:00").first()).toBeVisible();
    await expect(page.getByText("16:00").first()).toBeVisible();

    // 7-day forecast section labels
    await expect(page.getByText("7 日预报").first()).toBeVisible();
    await expect(page.getByText("今天").first()).toBeVisible();
    await expect(page.getByText("明天").first()).toBeVisible();

    // Quick nav buttons rendered in ExpandedWidget
    for (const label of ["预报", "雷达", "预警", "历史", "AI助手", "设置"]) {
      await expect(page.getByRole("button", { name: label }).first()).toBeVisible();
    }

    // Open full Detail Dashboard from expanded card header
    const detailBtn = page.getByRole("button", { name: "打开完整天气中心" });
    await expect(detailBtn).toBeVisible();
    await detailBtn.click();
    await expect(shell).toHaveAttribute("data-window-mode", "detail");

    expect(errors).toEqual([]);
  });

  test("navigates across all 8 Detail Dashboard tabs cleanly", async ({
    page,
  }) => {
    const errors = await mountWithBridge(
      page,
      createDefaultBridge({
        windowMode: "detail",
        activeTab: "overview",
        activeCityId: CITY_NEW_YORK.id,
      })
    );

    const shell = page.locator("[data-window-mode]");
    await expect(shell).toHaveAttribute("data-window-mode", "detail");

    const nav = page.getByRole("navigation", { name: /主功能导航|Main navigation/i });
    await expect(nav).toBeVisible();
    const main = page.locator("main");
    const subNav = main.getByTestId("weather-home-subtabs");

    // 1. Overview sub-tab inside Weather Home
    await expect(subNav.getByRole("button", { name: "概览" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(main.getByText("纽约").first()).toBeVisible();
    await expect(main.getByText("24小时逐小时预报").first()).toBeVisible();
    await expect(main.getByText("7日天气预报").first()).toBeVisible();
    await expect(main.getByText(/1004\s*hPa/i).first()).toBeVisible();

    // 2. Forecast sub-tab (24h / 48h / 7d / 16d toggles)
    await subNav.getByRole("button", { name: "预报" }).click();
    await expect(subNav.getByRole("button", { name: "预报" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    const btn24h = main.getByRole("button", { name: /24\s*小时逐小时|24h/i }).first();
    const btn48h = main.getByRole("button", { name: /48\s*小时逐小时|48h/i }).first();
    const btn7d = main.getByRole("button", { name: /未来\s*7\s*天|7天/i }).first();
    const btn16d = main.getByRole("button", { name: /未来\s*16\s*天|16天/i }).first();
    await expect(btn24h).toBeVisible();
    await expect(btn48h).toBeVisible();
    await expect(btn7d).toBeVisible();
    await expect(btn16d).toBeVisible();
    await btn48h.click();
    await btn7d.click();
    await btn16d.click();
    await btn24h.click();

    // 3. Radar sub-tab (RainViewer attribution + playback/timeline/opacity controls)
    await subNav.getByRole("button", { name: "天气雷达" }).click();
    await expect(subNav.getByRole("button", { name: "天气雷达" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(
      main.getByText(/Weather Radar by RainViewer/i).first()
    ).toBeVisible();
    await expect(
      main.getByRole("button", { name: /播放|暂停|Play|Pause/i }).first()
    ).toBeVisible();
    await expect(main.getByLabel("历史雷达时间轴")).toBeVisible();
    await expect(main.getByLabel("雷达图层透明度")).toBeVisible();

    // 4. Alerts sub-tab (active NWS alert for New York + unsupported notice for Beijing)
    await subNav.getByRole("button", { name: /气象预警/ }).click();
    await expect(subNav.getByRole("button", { name: /气象预警/ })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(
      main.getByText(/Severe Thunderstorm Warning/i).first()
    ).toBeVisible();
    await expect(
      main.getByText(/美国国家气象局\s*NWS|NWS/i).first()
    ).toBeVisible();

    // Switch active city in sidebar from New York to Beijing -> honest unsupported notice in mock bridge
    const sidebar = page.locator("aside").first();
    await sidebar.getByRole("button", { name: /北京/ }).click();
    await expect(
      main.getByText(/当前地区暂不支持实时官方气象预警|暂未接入|不会伪造/i).first()
    ).toBeVisible();

    // 5. Cities sub-tab (search bar + auto-location button + saved city list)
    await subNav.getByRole("button", { name: /城市管理/ }).click();
    await expect(subNav.getByRole("button", { name: /城市管理/ })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(main.getByLabel("搜索全球城市")).toBeVisible();
    await expect(
      main.getByRole("button", { name: /自动定位当前城市/ })
    ).toBeVisible();
    await expect(main.getByText("北京").first()).toBeVisible();
    await expect(main.getByText("纽约").first()).toBeVisible();

    // 6. Time Machine tab (distinct Reanalysis vs Forecast Archive vs Local Records)
    await nav.getByRole("button", { name: /时间机器|Time Machine/i }).click();
    await expect(
      main.getByText(/历史时间轴|再分析|Time Machine/i).first()
    ).toBeVisible();

    // 7. AI Copilot Sidebar (local rule engine badge + quick actions)
    const copilotBtn = page.getByRole("button", { name: /AI Copilot/i }).first();
    await copilotBtn.click();
    await expect(
      page.getByText(/本地规则引擎|Weather AI Copilot/i).first()
    ).toBeVisible();
    await copilotBtn.click();

    // 8. Settings tab (unit, opacity, AI config, and DB controls)
    await nav.getByRole("button", { name: /设置|Settings/i }).click();
    await expect(main.getByRole("button", { name: /°C 摄氏度/ })).toBeVisible();
    await expect(main.getByRole("button", { name: /°F 华氏度/ })).toBeVisible();
    await expect(main.getByRole("button", { name: "km/h" })).toBeVisible();
    await expect(main.getByRole("button", { name: "m/s" })).toBeVisible();
    await expect(main.getByRole("button", { name: "mph" })).toBeVisible();
    await expect(main.getByLabel("窗口背景透明度")).toBeVisible();
    await expect(main.getByText("API Base URL").first()).toBeVisible();
    await expect(main.getByText("Model Name").first()).toBeVisible();
    await expect(main.getByRole("button", { name: "保存配置" })).toBeVisible();
    await expect(main.getByRole("button", { name: "测试连接" })).toBeVisible();
    await expect(main.getByText(/数据管理\s*\(SQLite\)/).first()).toBeVisible();
    await expect(main.getByRole("button", { name: "备份数据库" })).toBeVisible();
    await expect(main.getByRole("button", { name: "清理天气缓存" })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("opens custom right-click context menu and collapses detail -> expanded -> compact on Escape", async ({
    page,
  }) => {
    const errors = await mountWithBridge(
      page,
      createDefaultBridge({
        windowMode: "detail",
        activeTab: "overview",
        activeCityId: CITY_BEIJING.id,
      })
    );

    const shell = page.locator("[data-window-mode]");
    await expect(shell).toHaveAttribute("data-window-mode", "detail");

    // Right-click inside the glass window shell to open custom context menu
    await page.locator(".glass-shell").click({
      button: "right",
      position: { x: 420, y: 240 },
    });

    const menu = page.getByRole("menu", { name: "Weather 快捷菜单" });
    await expect(menu).toBeVisible();
    await expect(
      menu.getByRole("menuitemradio", { name: "紧凑卡片" })
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitemradio", { name: "展开卡片" })
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitemradio", { name: "完整天气中心" })
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      menu.getByRole("menuitem", { name: "立即刷新天气" })
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitemcheckbox", { name: "锁定窗口位置" })
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitemcheckbox", { name: "始终置顶" })
    ).toBeVisible();
    await expect(menu.getByLabel("窗口透明度")).toBeVisible();

    // First Escape closes context menu without changing window mode
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(shell).toHaveAttribute("data-window-mode", "detail");

    // Second Escape collapses detail -> expanded
    await page.keyboard.press("Escape");
    await expect(shell).toHaveAttribute("data-window-mode", "expanded");

    // Third Escape collapses expanded -> compact
    await page.keyboard.press("Escape");
    await expect(shell).toHaveAttribute("data-window-mode", "compact");

    expect(errors).toEqual([]);
  });

  test("handles empty city list state cleanly without crashing", async ({
    page,
  }) => {
    const errors = await mountWithBridge(
      page,
      createDefaultBridge({
        windowMode: "detail",
        activeTab: "overview",
        cities: [],
        activeCityId: null,
        weatherByCity: {},
        alertsByCity: {},
        historyByKey: {},
      })
    );

    await expect(page.getByText(/添加城市|暂未添加/i).first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("handles weather fetch error state cleanly", async ({ page }) => {
    const errorMsg = "无法连接到 Open-Meteo 天气服务，请检查网络设置";
    const errors = await mountWithBridge(
      page,
      createDefaultBridge({
        windowMode: "detail",
        activeTab: "overview",
        activeCityId: CITY_BEIJING.id,
        weatherByCity: {},
        weatherError: {
          [CITY_BEIJING.id]: errorMsg,
        },
      })
    );

    await expect(page.getByText(/无法连接|加载失败|重试|错误/i).first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("handles offline stale cache state clearly while preserving weather data", async ({
    page,
  }) => {
    const staleBeijing: WeatherBundle = {
      ...BUNDLE_BEIJING,
      fromCache: true,
      isStale: true,
      warningMessage: "当前处于离线状态，正在展示本地缓存天气数据",
    };

    const errors = await mountWithBridge(
      page,
      createDefaultBridge({
        windowMode: "detail",
        activeTab: "overview",
        activeCityId: CITY_BEIJING.id,
        weatherByCity: {
          [CITY_BEIJING.id]: staleBeijing,
          [CITY_NEW_YORK.id]: BUNDLE_NEW_YORK,
        },
      })
    );

    await expect(page.getByText("北京").first()).toBeVisible();
    await expect(page.getByText(/5°/).first()).toBeVisible();
    await expect(page.getByText(/缓存|离线|Stale/i).first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
