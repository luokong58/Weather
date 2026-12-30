// Weather v1.5.0 & v2.0.0 Frontend TypeScript Contracts (1:1 mirror of src-tauri/src/models/v2.rs)

export type PrimaryNavSection =
  | "home"
  | "ambient"
  | "intelligence"
  | "time_machine"
  | "automation"
  | "calendar"
  | "travel"
  | "settings";

export type WeatherHomeSubTab = "overview" | "forecast" | "radar" | "alerts" | "cities";
export type IntelligenceSubTab = "lifestyle" | "confidence";

export interface WeatherEvent {
  eventId: string;
  eventType: string;
  cityId?: number | null;
  occurredAt: string;
  source: string;
  payload: Record<string, unknown>;
  schemaVersion: string;
}

export interface DesktopTheme {
  id: number;
  slug: string;
  name: string;
  category: "weather" | "sunrise" | "sunset" | "night" | "custom" | string;
  triggerScene: string;
  timePhase: "any" | "sunrise" | "day" | "sunset" | "night" | string;
  gradientCss: string;
  accentColor: string;
  surfaceOpacity: number;
  animationIntensity: "off" | "low" | "normal" | string;
  isBuiltin: boolean;
  isActive: boolean;
  dataSource: string;
  createdAt: string;
  updatedAt: string;
}

export interface AmbientState {
  autoThemeEnabled: boolean;
  lowPowerMode: boolean;
  currentTimePhase: "sunrise" | "day" | "sunset" | "night" | string;
  currentScene: string;
  activeTheme: DesktopTheme;
  themes: DesktopTheme[];
  sunriseAt?: string | null;
  sunsetAt?: string | null;
  resolvedReason: string;
}

export interface WallpaperProfile {
  id: number;
  name: string;
  mode: "procedural_weather" | "custom_image" | string;
  weatherScene: string;
  imagePath?: string | null;
  fitMode: string;
  enabled: boolean;
  isBuiltin: boolean;
  dataSource: string;
  createdAt: string;
  updatedAt: string;
}

export interface NewWallpaperProfileInput {
  name: string;
  mode: "procedural_weather" | "custom_image";
  weatherScene: string;
  imagePath?: string | null;
  fitMode?: string | null;
}

export interface WallpaperStatus {
  active: boolean;
  paused: boolean;
  autoSwitch: boolean;
  lowPower: boolean;
  restoreOnExit: boolean;
  originalWallpaperPath?: string | null;
  currentAppliedPath?: string | null;
  activeProfileId?: number | null;
  lastSceneKey?: string | null;
  monitorCount: number;
  renderStrategy: string;
  profiles: WallpaperProfile[];
}

export interface WallpaperConfigPatch {
  autoSwitch?: boolean;
  lowPower?: boolean;
  restoreOnExit?: boolean;
}

export interface WeatherEvidence {
  metric: string;
  value: string;
  impact: string;
}

export interface LifestyleRecommendation {
  id: number;
  cityId: number;
  category: "clothing" | "exercise" | "commute" | "laundry" | "photography" | "outdoor" | string;
  score: number;
  level: string;
  title: string;
  summary: string;
  tips: string[];
  aiExplanation?: string | null;
  evidence: WeatherEvidence[];
  dataSource: string;
  computedAt: string;
}

export interface LifestyleBundle {
  cityId: number;
  cityName: string;
  recommendations: LifestyleRecommendation[];
  aiMode: string;
  computedAt: string;
}

export interface ProactiveInsight {
  id: string;
  severity: "info" | "advisory" | "warning" | string;
  title: string;
  body: string;
  suggestedPrompt: string;
  intent: string;
  dataSource: string;
}

export interface AiActionLog {
  id: number;
  conversationId?: number | null;
  cityId?: number | null;
  intent: string;
  mode: string;
  status: string;
  latencyMs: number;
  summary: string;
  dataSource: string;
  createdAt: string;
}

export interface CopilotBriefing {
  cityId: number;
  cityName: string;
  mode: string;
  modeLabel: string;
  headline: string;
  proactiveInsights: ProactiveInsight[];
  recentLogs: AiActionLog[];
  generatedAt: string;
}

export interface TimelineSnapshot {
  id: number;
  cityId: number;
  snapshotDate: string;
  sourceKind: "historical_reanalysis" | "historical_forecast" | "local_record" | string;
  sourceLabel: string;
  tempMax?: number | null;
  tempMin?: number | null;
  tempMean?: number | null;
  precipitationSum?: number | null;
  windSpeedMax?: number | null;
  weatherCode?: number | null;
  dataSource: string;
  recordedAt: string;
}

export interface TimeMachineTimelineResponse {
  cityId: number;
  startDate: string;
  endDate: string;
  reanalysisSnapshots: TimelineSnapshot[];
  forecastArchiveSnapshots: TimelineSnapshot[];
  localRecordSnapshots: TimelineSnapshot[];
  provenanceNotice: string;
}

export interface MonthlyClimateStat {
  month: number;
  label: string;
  avgTempMax: number;
  avgTempMin: number;
  avgTempMean: number;
  totalPrecipMm: number;
  rainyDays: number;
}

export interface WrappedPosterData {
  cityName: string;
  year: number;
  personaTitle: string;
  personaSubtitle: string;
  accentGradient: string;
  highlights: string[];
  dataSourceBadge: string;
}

export interface AnnualWeatherReport {
  cityId: number;
  cityName: string;
  year: number;
  daysAnalyzed: number;
  avgTempMean: number;
  hottestDay?: string | null;
  hottestTemp?: number | null;
  coldestDay?: string | null;
  coldestTemp?: number | null;
  wettestDay?: string | null;
  wettestPrecipMm?: number | null;
  windiestDay?: string | null;
  windiestSpeedKmh?: number | null;
  totalPrecipMm: number;
  sunnyDays: number;
  cloudyDays: number;
  rainyDays: number;
  snowyDays: number;
  monthlyStats: MonthlyClimateStat[];
  wrappedPoster: WrappedPosterData;
  dataSource: string;
  disclaimer: string;
  generatedAt: string;
}

export interface CalendarSource {
  id: number;
  name: string;
  provider: "local" | "ics" | "outlook" | "google" | string;
  sourceUrl?: string | null;
  accessScope: string;
  authStatus: "connected" | "revoked" | "unconfigured" | "error" | string;
  enabled: boolean;
  lastSyncedAt?: string | null;
  lastError?: string | null;
  dataSource: string;
  createdAt: string;
  updatedAt: string;
}

export interface NewCalendarSourceInput {
  name: string;
  provider: "local" | "ics" | "outlook" | "google";
  sourceUrl?: string | null;
}

export interface CalendarWeatherLink {
  eventId: number;
  cityId?: number | null;
  riskLevel: "low" | "medium" | "high" | "unknown" | string;
  summary: string;
  tempExpected?: number | null;
  precipProbability?: number | null;
  windSpeed?: number | null;
  weatherCode?: number | null;
  dataSource: string;
  evaluatedAt: string;
}

export interface CalendarEventItem {
  id: number;
  sourceId: number;
  sourceName: string;
  provider: string;
  externalUid: string;
  title: string;
  description?: string | null;
  location?: string | null;
  startAt: string;
  endAt: string;
  timezone: string;
  allDay: boolean;
  cityId?: number | null;
  weatherLink?: CalendarWeatherLink | null;
  dataSource: string;
}

export interface NewCalendarEventInput {
  title: string;
  description?: string | null;
  location?: string | null;
  startAt: string;
  endAt: string;
  timezone?: string | null;
  allDay?: boolean;
  cityId?: number | null;
}

export interface IcsImportResult {
  sourceId: number;
  importedCount: number;
  skippedCount: number;
  warnings: string[];
}

export interface DataSourceStatusRecord {
  sourceId: string;
  displayName: string;
  modelVersion: string;
  status: "healthy" | "degraded" | "offline" | "mock" | "unknown" | string;
  lastSuccessAt?: string | null;
  lastAttemptAt?: string | null;
  latencyMs?: number | null;
  dataDelaySeconds?: number | null;
  lastError?: string | null;
  updatedAt: string;
}

export interface ModelComparisonPoint {
  time: string;
  ecmwfTemp?: number | null;
  gfsTemp?: number | null;
  iconTemp?: number | null;
  spreadTemp: number;
  ecmwfPrecipProb?: number | null;
  gfsPrecipProb?: number | null;
  iconPrecipProb?: number | null;
}

export interface EnsembleSpreadPoint {
  time: string;
  p10Temp: number;
  medianTemp: number;
  p90Temp: number;
  stdDevTemp: number;
  memberCount: number;
}

export interface ForecastVerificationRecord {
  id: number;
  cityId: number;
  modelName: string;
  targetDate: string;
  leadDays: number;
  predictedTempMax?: number | null;
  observedTempMax?: number | null;
  tempMaxAbsError?: number | null;
  predictedTempMin?: number | null;
  observedTempMin?: number | null;
  tempMinAbsError?: number | null;
  predictedPrecipSum?: number | null;
  observedPrecipSum?: number | null;
  precipAbsError?: number | null;
  observationSource: string;
  verifiedAt: string;
}

export interface ConfidenceReport {
  cityId: number;
  cityName: string;
  dataSources: DataSourceStatusRecord[];
  modelVersions: string[];
  modelComparison: ModelComparisonPoint[];
  avgInterModelSpreadC?: number | null;
  modelAgreementLabel: string;
  ensembleSpread: EnsembleSpreadPoint[];
  ensembleMemberCount: number;
  verifications: ForecastVerificationRecord[];
  verificationMaeMaxC?: number | null;
  verificationMaeMinC?: number | null;
  verificationSampleCount: number;
  scientificDisclaimer: string;
  generatedAt: string;
}

export interface AutomationTrigger {
  kind:
    | "temperature"
    | "precipitation_probability"
    | "wind_speed"
    | "weather_alert"
    | "air_quality"
    | "sunrise_sunset"
    | "schedule"
    | string;
  operator: "gt" | "gte" | "lt" | "lte" | "eq" | "contains" | "any" | string;
  threshold?: number | null;
  valueText?: string | null;
}

export interface AutomationCondition {
  kind: "time_window" | "city" | "weather_state" | "temperature_range" | "compound" | string;
  logic: "and" | "or" | string;
  cityId?: number | null;
  startHour?: number | null;
  endHour?: number | null;
  minValue?: number | null;
  maxValue?: number | null;
  weatherScene?: string | null;
}

export interface AutomationAction {
  kind:
    | "windows_notification"
    | "switch_ambient_theme"
    | "expand_widget"
    | "play_alert_sound"
    | "generate_ai_summary"
    | string;
  title?: string | null;
  message?: string | null;
  themeSlug?: string | null;
  soundKind?: string | null;
}

export interface AutomationRule {
  id: number;
  name: string;
  description: string;
  schemaVersion: string;
  ruleVersion: number;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  cooldownMinutes: number;
  maxRetries: number;
  lastTriggeredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRuleInput {
  id?: number | null;
  name: string;
  description: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  cooldownMinutes: number;
  maxRetries: number;
}

export interface AutomationExecution {
  id: number;
  ruleId: number;
  ruleVersion: number;
  cityId?: number | null;
  eventId?: string | null;
  dedupKey: string;
  isTest: boolean;
  attempt: number;
  status: string;
  triggerSummary: string;
  actionsExecuted: string[];
  errorMessage?: string | null;
  executedAt: string;
}

export interface TravelDailyPreview {
  date: string;
  tempMax?: number | null;
  tempMin?: number | null;
  precipMm?: number | null;
  windMax?: number | null;
  weatherCode?: number | null;
}

export interface TravelWeatherSnapshot {
  destinationId: number;
  dataSource: string;
  isClimateEstimate: boolean;
  weatherScore: number;
  avgTempMax?: number | null;
  avgTempMin?: number | null;
  totalPrecipMm?: number | null;
  rainyDays: number;
  maxWindKmh?: number | null;
  summary: string;
  packing: string[];
  activities: string[];
  daily: TravelDailyPreview[];
  disclaimer?: string | null;
  evaluatedAt: string;
}

export interface TravelDestination {
  id: number;
  planId: number;
  cityName: string;
  country: string;
  admin1: string;
  latitude: number;
  longitude: number;
  timezone: string;
  arrivalDate: string;
  departureDate: string;
  sortOrder: number;
  notes: string;
  weather?: TravelWeatherSnapshot | null;
}

export interface TravelPlan {
  id: number;
  title: string;
  notes: string;
  startDate: string;
  endDate: string;
  status: string;
  destinations: TravelDestination[];
  createdAt: string;
  updatedAt: string;
}

export interface NewTravelPlanInput {
  title: string;
  notes?: string | null;
  startDate: string;
  endDate: string;
}

export interface NewTravelDestinationInput {
  planId: number;
  cityName: string;
  country: string;
  admin1: string;
  latitude: number;
  longitude: number;
  timezone: string;
  arrivalDate: string;
  departureDate: string;
  notes?: string | null;
}
