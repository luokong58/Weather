export type WindowMode = "compact" | "expanded" | "detail";
export type DetailTab =
  | "overview"
  | "forecast"
  | "radar"
  | "alerts"
  | "history"
  | "ai"
  | "cities"
  | "settings";

export type TemperatureUnit = "celsius" | "fahrenheit";
export type WindSpeedUnit = "kmh" | "ms" | "mph";
export type WidgetSizePreset = "small" | "medium" | "large";
export type AlertSeverity = "Extreme" | "Severe" | "Moderate" | "Minor" | "Unknown";

export interface City {
  id: number;
  name: string;
  localName?: string | null;
  country: string;
  countryCode: string;
  admin1: string;
  latitude: number;
  longitude: number;
  timezone: string;
  isDefault: boolean;
  sortOrder: number;
  isAutoLocated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CitySearchResult {
  name: string;
  localName?: string | null;
  country: string;
  countryCode: string;
  admin1: string;
  latitude: number;
  longitude: number;
  timezone: string;
  population?: number | null;
}

export interface NewCityInput {
  name: string;
  localName?: string | null;
  country: string;
  countryCode: string;
  admin1: string;
  latitude: number;
  longitude: number;
  timezone: string;
  isDefault?: boolean;
  isAutoLocated?: boolean;
}

export interface CurrentWeather {
  time: string;
  temperature2m: number;
  apparentTemperature: number;
  relativeHumidity2m: number;
  precipitation: number;
  rain: number;
  showers: number;
  snowfall: number;
  weatherCode: number;
  cloudCover: number;
  pressureMsl: number;
  windSpeed10m: number;
  windDirection10m: number;
  windGusts10m: number;
  visibility?: number | null;
  uvIndex?: number | null;
  isDay: boolean;
}

export interface HourlyForecastPoint {
  time: string;
  temperature2m: number;
  apparentTemperature?: number | null;
  precipitationProbability?: number | null;
  precipitation?: number | null;
  weatherCode: number;
  windSpeed10m?: number | null;
  windDirection10m?: number | null;
  relativeHumidity2m?: number | null;
  uvIndex?: number | null;
  visibility?: number | null;
  isDay: boolean;
}

export interface DailyForecastPoint {
  date: string;
  weatherCode: number;
  temperature2mMax: number;
  temperature2mMin: number;
  sunrise?: string | null;
  sunset?: string | null;
  uvIndexMax?: number | null;
  precipitationSum?: number | null;
  precipitationProbabilityMax?: number | null;
  windSpeed10mMax?: number | null;
  windDirection10mDominant?: number | null;
}

export interface AirQualityData {
  time: string;
  europeanAqi?: number | null;
  usAqi?: number | null;
  pm25?: number | null;
  pm10?: number | null;
  carbonMonoxide?: number | null;
  nitrogenDioxide?: number | null;
  ozone?: number | null;
  uvIndex?: number | null;
  dataSource: string;
}

export interface WeatherBundle {
  city: City;
  timezone: string;
  utcOffsetSeconds: number;
  current: CurrentWeather;
  hourly: HourlyForecastPoint[];
  daily: DailyForecastPoint[];
  airQuality?: AirQualityData | null;
  dataSource: string;
  fromCache: boolean;
  isStale: boolean;
  fetchedAt: string;
  warningMessage?: string | null;
}

export interface RadarFrame {
  time: number;
  path: string;
  tileUrlTemplate: string;
}

export interface RadarManifest {
  provider: string;
  attribution: string;
  host: string;
  generatedAt: number;
  maxZoom: number;
  pastFrames: RadarFrame[];
  hasNowcast: boolean;
  freeTierNotice: string;
  fromCache: boolean;
  fetchedAt: string;
}

export interface WeatherAlert {
  id: number;
  alertUid: string;
  cityId: number;
  provider: string;
  severity: AlertSeverity | string;
  urgency: string;
  certainty: string;
  event: string;
  headline: string;
  description: string;
  instruction?: string | null;
  areaDesc: string;
  effectiveAt?: string | null;
  onsetAt?: string | null;
  expiresAt?: string | null;
  endsAt?: string | null;
  sourceUrl?: string | null;
  status: "active" | "resolved" | string;
  notifiedAt?: string | null;
  fetchedAt: string;
}

export interface WeatherAlertsResponse {
  cityId: number;
  supported: boolean;
  providerName: string;
  coverageNotice: string;
  activeAlerts: WeatherAlert[];
  resolvedAlerts: WeatherAlert[];
  newlyTriggered: WeatherAlert[];
  fetchedAt: string;
}

export interface HistoricalWeatherDay {
  date: string;
  tempMax?: number | null;
  tempMin?: number | null;
  tempMean?: number | null;
  precipitationSum?: number | null;
  rainSum?: number | null;
  snowfallSum?: number | null;
  windSpeedMax?: number | null;
  weatherCode?: number | null;
  sunrise?: string | null;
  sunset?: string | null;
  dataSource: string;
}

export interface LocalWeatherRecord {
  id: number;
  cityId: number;
  recordedAt: string;
  temperature: number;
  apparentTemperature?: number | null;
  humidity?: number | null;
  precipitation?: number | null;
  windSpeed?: number | null;
  pressure?: number | null;
  weatherCode?: number | null;
  dataSource: string;
}

export interface HistoricalWeatherResponse {
  cityId: number;
  startDate: string;
  endDate: string;
  historicalDays: HistoricalWeatherDay[];
  localRecords: LocalWeatherRecord[];
  historicalSourceLabel: string;
  localRecordsSourceLabel: string;
  disclaimer: string;
  fromCache: boolean;
}

export interface AiConfig {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  temperature: number;
}

export interface AiConfigInput {
  baseUrl: string;
  model: string;
  apiKey?: string | null;
  temperature?: number | null;
}

export interface AiTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  message: string;
}

export interface AiConversation {
  id: number;
  title: string;
  cityId?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: number;
  conversationId: number;
  role: "user" | "assistant" | string;
  content: string;
  mode: "ai_api" | "local_rule_engine" | string;
  weatherContextJson?: string | null;
  createdAt: string;
}

export interface AiAskRequest {
  conversationId?: number | null;
  cityId: number;
  prompt: string;
  intent?: string | null;
  compareCityIds?: number[] | null;
  historyStartDate?: string | null;
  historyEndDate?: string | null;
}

export interface AiAskResponse {
  conversationId: number;
  userMessage: AiMessage;
  assistantMessage: AiMessage;
  mode: "ai_api" | "local_rule_engine" | string;
  modeLabel: string;
  fallbackReason?: string | null;
}

export interface UserSettings {
  language: string;
  temperatureUnit: TemperatureUnit;
  windSpeedUnit: WindSpeedUnit;
  autoLocationEnabled: boolean;
  autoRefreshMinutes: number;
  widgetSize: WidgetSizePreset;
  widgetOpacity: number;
  alwaysOnTop: boolean;
  positionLocked: boolean;
  launchAtStartup: boolean;
  animationsEnabled: boolean;
  reduceMotion: boolean;
  lowPowerMode: boolean;
  notificationsEnabled: boolean;
  alertMinSeverity: AlertSeverity;
  aiBaseUrl: string;
  aiModel: string;
  aiTemperature: number;
  windowMode: WindowMode;
  windowX?: number | null;
  windowY?: number | null;
  windowWidth?: number | null;
  windowHeight?: number | null;
}

export interface AutoLocationResult {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  cityName: string;
  admin1: string;
  country: string;
  countryCode: string;
  timezone: string;
  source: string;
}

export interface DatabaseInfo {
  dbPath: string;
  isPortable: boolean;
  sizeBytes: number;
  cityCount: number;
  cacheCount: number;
  historyCount: number;
  recordCount: number;
  alertCount: number;
  schemaVersion: number;
}

export interface AppErrorPayload {
  code: string;
  message: string;
}
