pub mod v2;
pub use v2::*;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct City {
    pub id: i64,
    pub name: String,
    pub local_name: Option<String>,
    pub country: String,
    pub country_code: String,
    pub admin1: String,
    pub latitude: f64,
    pub longitude: f64,
    pub timezone: String,
    pub is_default: bool,
    pub sort_order: i32,
    pub is_auto_located: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CitySearchResult {
    pub name: String,
    pub local_name: Option<String>,
    pub country: String,
    pub country_code: String,
    pub admin1: String,
    pub latitude: f64,
    pub longitude: f64,
    pub timezone: String,
    pub population: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewCityInput {
    pub name: String,
    pub local_name: Option<String>,
    pub country: String,
    pub country_code: String,
    pub admin1: String,
    pub latitude: f64,
    pub longitude: f64,
    pub timezone: String,
    pub is_default: Option<bool>,
    pub is_auto_located: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentWeather {
    pub time: String,
    pub temperature_2m: f64,
    pub apparent_temperature: f64,
    pub relative_humidity_2m: f64,
    pub precipitation: f64,
    pub rain: f64,
    pub showers: f64,
    pub snowfall: f64,
    pub weather_code: i32,
    pub cloud_cover: f64,
    pub pressure_msl: f64,
    pub wind_speed_10m: f64,
    pub wind_direction_10m: f64,
    pub wind_gusts_10m: f64,
    pub visibility: Option<f64>,
    pub uv_index: Option<f64>,
    pub is_day: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HourlyForecastPoint {
    pub time: String,
    pub temperature_2m: f64,
    pub apparent_temperature: Option<f64>,
    pub precipitation_probability: Option<f64>,
    pub precipitation: Option<f64>,
    pub weather_code: i32,
    pub wind_speed_10m: Option<f64>,
    pub wind_direction_10m: Option<f64>,
    pub relative_humidity_2m: Option<f64>,
    pub uv_index: Option<f64>,
    pub visibility: Option<f64>,
    pub is_day: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyForecastPoint {
    pub date: String,
    pub weather_code: i32,
    pub temperature_2m_max: f64,
    pub temperature_2m_min: f64,
    pub sunrise: Option<String>,
    pub sunset: Option<String>,
    pub uv_index_max: Option<f64>,
    pub precipitation_sum: Option<f64>,
    pub precipitation_probability_max: Option<f64>,
    pub wind_speed_10m_max: Option<f64>,
    pub wind_direction_10m_dominant: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AirQualityData {
    pub time: String,
    pub european_aqi: Option<f64>,
    pub us_aqi: Option<f64>,
    pub pm2_5: Option<f64>,
    pub pm10: Option<f64>,
    pub carbon_monoxide: Option<f64>,
    pub nitrogen_dioxide: Option<f64>,
    pub ozone: Option<f64>,
    pub uv_index: Option<f64>,
    pub data_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherBundle {
    pub city: City,
    pub timezone: String,
    pub utc_offset_seconds: i32,
    pub current: CurrentWeather,
    pub hourly: Vec<HourlyForecastPoint>,
    pub daily: Vec<DailyForecastPoint>,
    pub air_quality: Option<AirQualityData>,
    pub data_source: String,
    pub from_cache: bool,
    pub is_stale: bool,
    pub fetched_at: String,
    pub warning_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RadarFrame {
    pub time: i64,
    pub path: String,
    pub tile_url_template: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RadarManifest {
    pub provider: String,
    pub attribution: String,
    pub host: String,
    pub generated_at: i64,
    pub max_zoom: u8,
    pub past_frames: Vec<RadarFrame>,
    pub has_nowcast: bool,
    pub free_tier_notice: String,
    pub from_cache: bool,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherAlert {
    pub id: i64,
    pub alert_uid: String,
    pub city_id: i64,
    pub provider: String,
    pub severity: String,
    pub urgency: String,
    pub certainty: String,
    pub event: String,
    pub headline: String,
    pub description: String,
    pub instruction: Option<String>,
    pub area_desc: String,
    pub effective_at: Option<String>,
    pub onset_at: Option<String>,
    pub expires_at: Option<String>,
    pub ends_at: Option<String>,
    pub source_url: Option<String>,
    pub status: String,
    pub notified_at: Option<String>,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherAlertsResponse {
    pub city_id: i64,
    pub supported: bool,
    pub provider_name: String,
    pub coverage_notice: String,
    pub active_alerts: Vec<WeatherAlert>,
    pub resolved_alerts: Vec<WeatherAlert>,
    pub newly_triggered: Vec<WeatherAlert>,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricalWeatherDay {
    pub date: String,
    pub temp_max: Option<f64>,
    pub temp_min: Option<f64>,
    pub temp_mean: Option<f64>,
    pub precipitation_sum: Option<f64>,
    pub rain_sum: Option<f64>,
    pub snowfall_sum: Option<f64>,
    pub wind_speed_max: Option<f64>,
    pub weather_code: Option<i32>,
    pub sunrise: Option<String>,
    pub sunset: Option<String>,
    pub data_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWeatherRecord {
    pub id: i64,
    pub city_id: i64,
    pub recorded_at: String,
    pub temperature: f64,
    pub apparent_temperature: Option<f64>,
    pub humidity: Option<f64>,
    pub precipitation: Option<f64>,
    pub wind_speed: Option<f64>,
    pub pressure: Option<f64>,
    pub weather_code: Option<i32>,
    pub data_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricalWeatherResponse {
    pub city_id: i64,
    pub start_date: String,
    pub end_date: String,
    pub historical_days: Vec<HistoricalWeatherDay>,
    pub local_records: Vec<LocalWeatherRecord>,
    pub historical_source_label: String,
    pub local_records_source_label: String,
    pub disclaimer: String,
    pub from_cache: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub temperature: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigInput {
    pub base_url: String,
    pub model: String,
    pub api_key: Option<String>,
    pub temperature: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub model: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConversation {
    pub id: i64,
    pub title: String,
    pub city_id: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMessage {
    pub id: i64,
    pub conversation_id: i64,
    pub role: String,
    pub content: String,
    pub mode: String,
    pub weather_context_json: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAskRequest {
    pub conversation_id: Option<i64>,
    pub city_id: i64,
    pub prompt: String,
    pub intent: Option<String>,
    pub compare_city_ids: Option<Vec<i64>>,
    pub history_start_date: Option<String>,
    pub history_end_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAskResponse {
    pub conversation_id: i64,
    pub user_message: AiMessage,
    pub assistant_message: AiMessage,
    pub mode: String,
    pub mode_label: String,
    pub fallback_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserSettings {
    pub language: String,
    pub temperature_unit: String,
    pub wind_speed_unit: String,
    pub auto_location_enabled: bool,
    pub auto_refresh_minutes: u32,
    pub widget_size: String,
    pub widget_opacity: f64,
    pub always_on_top: bool,
    pub position_locked: bool,
    pub launch_at_startup: bool,
    pub animations_enabled: bool,
    pub reduce_motion: bool,
    pub low_power_mode: bool,
    pub notifications_enabled: bool,
    pub alert_min_severity: String,
    pub ai_base_url: String,
    pub ai_model: String,
    pub ai_temperature: f32,
    pub window_mode: String,
    pub window_x: Option<i32>,
    pub window_y: Option<i32>,
    pub window_width: Option<u32>,
    pub window_height: Option<u32>,
}

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            language: "zh-CN".to_string(),
            temperature_unit: "celsius".to_string(),
            wind_speed_unit: "kmh".to_string(),
            auto_location_enabled: false,
            auto_refresh_minutes: 15,
            widget_size: "medium".to_string(),
            widget_opacity: 0.92,
            always_on_top: true,
            position_locked: false,
            launch_at_startup: false,
            animations_enabled: true,
            reduce_motion: false,
            low_power_mode: false,
            notifications_enabled: true,
            alert_min_severity: "Moderate".to_string(),
            ai_base_url: "https://api.openai.com/v1".to_string(),
            ai_model: "gpt-4o-mini".to_string(),
            ai_temperature: 0.4,
            window_mode: "compact".to_string(),
            window_x: None,
            window_y: None,
            window_width: None,
            window_height: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoLocationResult {
    pub latitude: f64,
    pub longitude: f64,
    pub accuracy_meters: Option<f64>,
    pub city_name: String,
    pub admin1: String,
    pub country: String,
    pub country_code: String,
    pub timezone: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseInfo {
    pub db_path: String,
    pub is_portable: bool,
    pub size_bytes: u64,
    pub city_count: i64,
    pub cache_count: i64,
    pub history_count: i64,
    pub record_count: i64,
    pub alert_count: i64,
    pub schema_version: i32,
}
