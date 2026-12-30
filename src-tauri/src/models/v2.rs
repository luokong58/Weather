use serde::{Deserialize, Serialize};
use serde_json::Value;

// ============================================================
// 1. Weather Event Bus (Unified Schema v2.0)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherEvent {
    pub event_id: String,
    pub event_type: String,
    pub city_id: Option<i64>,
    pub occurred_at: String,
    pub source: String,
    pub payload: Value,
    pub schema_version: String,
}

// ============================================================
// 2. Weather Ambient & Dynamic Wallpaper
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopTheme {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub category: String,
    pub trigger_scene: String,
    pub time_phase: String,
    pub gradient_css: String,
    pub accent_color: String,
    pub surface_opacity: f64,
    pub animation_intensity: String,
    pub is_builtin: bool,
    pub is_active: bool,
    pub data_source: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AmbientState {
    pub auto_theme_enabled: bool,
    pub low_power_mode: bool,
    pub current_time_phase: String, // sunrise | day | sunset | night
    pub current_scene: String,
    pub active_theme: DesktopTheme,
    pub themes: Vec<DesktopTheme>,
    pub sunrise_at: Option<String>,
    pub sunset_at: Option<String>,
    pub resolved_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperProfile {
    pub id: i64,
    pub name: String,
    pub mode: String,          // procedural_weather | custom_image
    pub weather_scene: String, // any | clear | partly-cloudy | cloudy | fog | rain | snow | thunderstorm | sunrise | sunset | night
    pub image_path: Option<String>,
    pub fit_mode: String,
    pub enabled: bool,
    pub is_builtin: bool,
    pub data_source: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewWallpaperProfileInput {
    pub name: String,
    pub mode: String,
    pub weather_scene: String,
    pub image_path: Option<String>,
    pub fit_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperStatus {
    pub active: bool,
    pub paused: bool,
    pub auto_switch: bool,
    pub low_power: bool,
    pub restore_on_exit: bool,
    pub original_wallpaper_path: Option<String>,
    pub current_applied_path: Option<String>,
    pub active_profile_id: Option<i64>,
    pub last_scene_key: Option<String>,
    pub monitor_count: usize,
    pub render_strategy: String,
    pub profiles: Vec<WallpaperProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperConfigPatch {
    pub auto_switch: Option<bool>,
    pub low_power: Option<bool>,
    pub restore_on_exit: Option<bool>,
}

// ============================================================
// 3. Weather Lifestyle Engine
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherEvidence {
    pub metric: String,
    pub value: String,
    pub impact: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LifestyleRecommendation {
    pub id: i64,
    pub city_id: i64,
    pub category: String, // clothing | exercise | commute | laundry | photography | outdoor
    pub score: i32,
    pub level: String,
    pub title: String,
    pub summary: String,
    pub tips: Vec<String>,
    pub ai_explanation: Option<String>,
    pub evidence: Vec<WeatherEvidence>,
    pub data_source: String,
    pub computed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LifestyleBundle {
    pub city_id: i64,
    pub city_name: String,
    pub recommendations: Vec<LifestyleRecommendation>,
    pub ai_mode: String,
    pub computed_at: String,
}

// ============================================================
// 4. Weather AI Copilot Workspace
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProactiveInsight {
    pub id: String,
    pub severity: String, // info | advisory | warning
    pub title: String,
    pub body: String,
    pub suggested_prompt: String,
    pub intent: String,
    pub data_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiActionLog {
    pub id: i64,
    pub conversation_id: Option<i64>,
    pub city_id: Option<i64>,
    pub intent: String,
    pub mode: String,
    pub status: String,
    pub latency_ms: i64,
    pub summary: String,
    pub data_source: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopilotBriefing {
    pub city_id: i64,
    pub city_name: String,
    pub mode: String,
    pub mode_label: String,
    pub headline: String,
    pub proactive_insights: Vec<ProactiveInsight>,
    pub recent_logs: Vec<AiActionLog>,
    pub generated_at: String,
}

// ============================================================
// 5. Weather Time Machine & Annual Wrapped
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineSnapshot {
    pub id: i64,
    pub city_id: i64,
    pub snapshot_date: String,
    pub source_kind: String, // historical_reanalysis | historical_forecast | local_record
    pub source_label: String,
    pub temp_max: Option<f64>,
    pub temp_min: Option<f64>,
    pub temp_mean: Option<f64>,
    pub precipitation_sum: Option<f64>,
    pub wind_speed_max: Option<f64>,
    pub weather_code: Option<i32>,
    pub data_source: String,
    pub recorded_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeMachineTimelineResponse {
    pub city_id: i64,
    pub start_date: String,
    pub end_date: String,
    pub reanalysis_snapshots: Vec<TimelineSnapshot>,
    pub forecast_archive_snapshots: Vec<TimelineSnapshot>,
    pub local_record_snapshots: Vec<TimelineSnapshot>,
    pub provenance_notice: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyClimateStat {
    pub month: u32,
    pub label: String,
    pub avg_temp_max: f64,
    pub avg_temp_min: f64,
    pub avg_temp_mean: f64,
    pub total_precip_mm: f64,
    pub rainy_days: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedPosterData {
    pub city_name: String,
    pub year: i32,
    pub persona_title: String,
    pub persona_subtitle: String,
    pub accent_gradient: String,
    pub highlights: Vec<String>,
    pub data_source_badge: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnualWeatherReport {
    pub city_id: i64,
    pub city_name: String,
    pub year: i32,
    pub days_analyzed: i32,
    pub avg_temp_mean: f64,
    pub hottest_day: Option<String>,
    pub hottest_temp: Option<f64>,
    pub coldest_day: Option<String>,
    pub coldest_temp: Option<f64>,
    pub wettest_day: Option<String>,
    pub wettest_precip_mm: Option<f64>,
    pub windiest_day: Option<String>,
    pub windiest_speed_kmh: Option<f64>,
    pub total_precip_mm: f64,
    pub sunny_days: u32,
    pub cloudy_days: u32,
    pub rainy_days: u32,
    pub snowy_days: u32,
    pub monthly_stats: Vec<MonthlyClimateStat>,
    pub wrapped_poster: WrappedPosterData,
    pub data_source: String,
    pub disclaimer: String,
    pub generated_at: String,
}

// ============================================================
// 6. Weather Calendar & Read-Only Connectors
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSource {
    pub id: i64,
    pub name: String,
    pub provider: String, // local | ics | outlook | google
    pub source_url: Option<String>,
    pub access_scope: String, // always read_only for external
    pub auth_status: String,  // connected | revoked | unconfigured | error
    pub enabled: bool,
    pub last_synced_at: Option<String>,
    pub last_error: Option<String>,
    pub data_source: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewCalendarSourceInput {
    pub name: String,
    pub provider: String,
    pub source_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarWeatherLink {
    pub event_id: i64,
    pub city_id: Option<i64>,
    pub risk_level: String, // low | medium | high | unknown
    pub summary: String,
    pub temp_expected: Option<f64>,
    pub precip_probability: Option<f64>,
    pub wind_speed: Option<f64>,
    pub weather_code: Option<i32>,
    pub data_source: String,
    pub evaluated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventItem {
    pub id: i64,
    pub source_id: i64,
    pub source_name: String,
    pub provider: String,
    pub external_uid: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub start_at: String,
    pub end_at: String,
    pub timezone: String,
    pub all_day: bool,
    pub city_id: Option<i64>,
    pub weather_link: Option<CalendarWeatherLink>,
    pub data_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewCalendarEventInput {
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub start_at: String,
    pub end_at: String,
    pub timezone: Option<String>,
    pub all_day: Option<bool>,
    pub city_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IcsImportResult {
    pub source_id: i64,
    pub imported_count: usize,
    pub skipped_count: usize,
    pub warnings: Vec<String>,
}

// ============================================================
// 7. Weather Confidence Center
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSourceStatusRecord {
    pub source_id: String,
    pub display_name: String,
    pub model_version: String,
    pub status: String,
    pub last_success_at: Option<String>,
    pub last_attempt_at: Option<String>,
    pub latency_ms: Option<i64>,
    pub data_delay_seconds: Option<i64>,
    pub last_error: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelComparisonPoint {
    pub time: String,
    pub ecmwf_temp: Option<f64>,
    pub gfs_temp: Option<f64>,
    pub icon_temp: Option<f64>,
    pub spread_temp: f64,
    pub ecmwf_precip_prob: Option<f64>,
    pub gfs_precip_prob: Option<f64>,
    pub icon_precip_prob: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnsembleSpreadPoint {
    pub time: String,
    pub p10_temp: f64,
    pub median_temp: f64,
    pub p90_temp: f64,
    pub std_dev_temp: f64,
    pub member_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForecastVerificationRecord {
    pub id: i64,
    pub city_id: i64,
    pub model_name: String,
    pub target_date: String,
    pub lead_days: i32,
    pub predicted_temp_max: Option<f64>,
    pub observed_temp_max: Option<f64>,
    pub temp_max_abs_error: Option<f64>,
    pub predicted_temp_min: Option<f64>,
    pub observed_temp_min: Option<f64>,
    pub temp_min_abs_error: Option<f64>,
    pub predicted_precip_sum: Option<f64>,
    pub observed_precip_sum: Option<f64>,
    pub precip_abs_error: Option<f64>,
    pub observation_source: String,
    pub verified_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfidenceReport {
    pub city_id: i64,
    pub city_name: String,
    pub data_sources: Vec<DataSourceStatusRecord>,
    pub model_versions: Vec<String>,
    pub model_comparison: Vec<ModelComparisonPoint>,
    pub avg_inter_model_spread_c: Option<f64>,
    pub model_agreement_label: String,
    pub ensemble_spread: Vec<EnsembleSpreadPoint>,
    pub ensemble_member_count: usize,
    pub verifications: Vec<ForecastVerificationRecord>,
    pub verification_mae_max_c: Option<f64>,
    pub verification_mae_min_c: Option<f64>,
    pub verification_sample_count: usize,
    pub scientific_disclaimer: String,
    pub generated_at: String,
}

// ============================================================
// 8. Weather Automation Engine (Allowlisted Safe Actions Only)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationTrigger {
    pub kind: String, // temperature | precipitation_probability | wind_speed | weather_alert | air_quality | sunrise_sunset | schedule
    pub operator: String, // gt | gte | lt | lte | eq | contains | any
    pub threshold: Option<f64>,
    pub value_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationCondition {
    pub kind: String, // time_window | city | weather_state | temperature_range | compound
    pub logic: String, // and | or
    pub city_id: Option<i64>,
    pub start_hour: Option<u32>,
    pub end_hour: Option<u32>,
    pub min_value: Option<f64>,
    pub max_value: Option<f64>,
    pub weather_scene: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationAction {
    pub kind: String, // ONLY allowlisted: windows_notification | switch_ambient_theme | expand_widget | play_alert_sound | generate_ai_summary
    pub title: Option<String>,
    pub message: Option<String>,
    pub theme_slug: Option<String>,
    pub sound_kind: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRule {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub schema_version: String,
    pub rule_version: i32,
    pub enabled: bool,
    pub trigger: AutomationTrigger,
    pub conditions: Vec<AutomationCondition>,
    pub actions: Vec<AutomationAction>,
    pub cooldown_minutes: i32,
    pub max_retries: i32,
    pub last_triggered_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRuleInput {
    pub id: Option<i64>,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub trigger: AutomationTrigger,
    pub conditions: Vec<AutomationCondition>,
    pub actions: Vec<AutomationAction>,
    pub cooldown_minutes: i32,
    pub max_retries: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationExecution {
    pub id: i64,
    pub rule_id: i64,
    pub rule_version: i32,
    pub city_id: Option<i64>,
    pub event_id: Option<String>,
    pub dedup_key: String,
    pub is_test: bool,
    pub attempt: i32,
    pub status: String,
    pub trigger_summary: String,
    pub actions_executed: Vec<String>,
    pub error_message: Option<String>,
    pub executed_at: String,
}

// ============================================================
// 9. Weather Travel Planner
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelDailyPreview {
    pub date: String,
    pub temp_max: Option<f64>,
    pub temp_min: Option<f64>,
    pub precip_mm: Option<f64>,
    pub wind_max: Option<f64>,
    pub weather_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelWeatherSnapshot {
    pub destination_id: i64,
    pub data_source: String,
    pub is_climate_estimate: bool,
    pub weather_score: i32,
    pub avg_temp_max: Option<f64>,
    pub avg_temp_min: Option<f64>,
    pub total_precip_mm: Option<f64>,
    pub rainy_days: i32,
    pub max_wind_kmh: Option<f64>,
    pub summary: String,
    pub packing: Vec<String>,
    pub activities: Vec<String>,
    pub daily: Vec<TravelDailyPreview>,
    pub disclaimer: Option<String>,
    pub evaluated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelDestination {
    pub id: i64,
    pub plan_id: i64,
    pub city_name: String,
    pub country: String,
    pub admin1: String,
    pub latitude: f64,
    pub longitude: f64,
    pub timezone: String,
    pub arrival_date: String,
    pub departure_date: String,
    pub sort_order: i32,
    pub notes: String,
    pub weather: Option<TravelWeatherSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelPlan {
    pub id: i64,
    pub title: String,
    pub notes: String,
    pub start_date: String,
    pub end_date: String,
    pub status: String,
    pub destinations: Vec<TravelDestination>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTravelPlanInput {
    pub title: String,
    pub notes: Option<String>,
    pub start_date: String,
    pub end_date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTravelDestinationInput {
    pub plan_id: i64,
    pub city_name: String,
    pub country: String,
    pub admin1: String,
    pub latitude: f64,
    pub longitude: f64,
    pub timezone: String,
    pub arrival_date: String,
    pub departure_date: String,
    pub notes: Option<String>,
}
