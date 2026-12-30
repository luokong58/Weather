use std::time::Duration;

use chrono::{Local, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::{
    AirQualityData, CitySearchResult, CurrentWeather, DailyForecastPoint, HistoricalWeatherDay,
    HourlyForecastPoint,
};

pub const USER_AGENT: &str = "WeatherDesktop/1.0.0";
pub const REQUEST_TIMEOUT_SECS: u64 = 12;

pub const DEFAULT_FORECAST_BASE: &str = "https://api.open-meteo.com/v1/forecast";
pub const DEFAULT_GEOCODING_BASE: &str = "https://geocoding-api.open-meteo.com/v1/search";
pub const DEFAULT_AIR_QUALITY_BASE: &str = "https://air-quality-api.open-meteo.com/v1/air-quality";
pub const DEFAULT_ARCHIVE_BASE: &str = "https://archive-api.open-meteo.com/v1/archive";

pub const AIR_QUALITY_DATA_SOURCE: &str = "open_meteo_air_quality";
pub const HISTORICAL_DATA_SOURCE: &str = "open_meteo_historical_reanalysis";

const CURRENT_FIELDS: &str = "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day,visibility,uv_index";
const HOURLY_FIELDS: &str = "temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_direction_10m,relative_humidity_2m,uv_index,visibility,is_day";
const DAILY_FIELDS: &str = "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant";
const AIR_QUALITY_FIELDS: &str =
    "european_aqi,us_aqi,pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone,uv_index";
const HISTORICAL_DAILY_FIELDS: &str = "weather_code,temperature_2m_max,temperature_2m_min,temperature_2m_mean,precipitation_sum,rain_sum,snowfall_sum,wind_speed_10m_max,sunrise,sunset";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenMeteoForecastResult {
    pub timezone: String,
    pub utc_offset_seconds: i32,
    pub current: CurrentWeather,
    pub hourly: Vec<HourlyForecastPoint>,
    pub daily: Vec<DailyForecastPoint>,
}

#[derive(Debug, Clone)]
pub struct OpenMeteoProvider {
    client: reqwest::Client,
    forecast_base: String,
    geocoding_base: String,
    air_quality_base: String,
    archive_base: String,
}

impl Default for OpenMeteoProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl OpenMeteoProvider {
    pub fn new() -> Self {
        Self::with_base_urls(
            DEFAULT_FORECAST_BASE,
            DEFAULT_GEOCODING_BASE,
            DEFAULT_AIR_QUALITY_BASE,
            DEFAULT_ARCHIVE_BASE,
        )
    }

    pub fn with_base_urls(
        forecast_base: impl Into<String>,
        geocoding_base: impl Into<String>,
        air_quality_base: impl Into<String>,
        archive_base: impl Into<String>,
    ) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .user_agent(USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            forecast_base: forecast_base.into(),
            geocoding_base: geocoding_base.into(),
            air_quality_base: air_quality_base.into(),
            archive_base: archive_base.into(),
        }
    }

    pub async fn fetch_forecast(&self, lat: f64, lon: f64) -> AppResult<OpenMeteoForecastResult> {
        validate_coordinates(lat, lon)?;
        let lat_str = format_coord(lat);
        let lon_str = format_coord(lon);

        let req = self.client.get(&self.forecast_base).query(&[
            ("latitude", lat_str.as_str()),
            ("longitude", lon_str.as_str()),
            ("current", CURRENT_FIELDS),
            ("hourly", HOURLY_FIELDS),
            ("daily", DAILY_FIELDS),
            ("forecast_hours", "48"),
            ("forecast_days", "16"),
            ("timezone", "auto"),
        ]);

        let body = self
            .send_request_text(req, "Open-Meteo 天气预报服务")
            .await?;
        parse_forecast_json(&body)
    }

    pub async fn fetch_air_quality(&self, lat: f64, lon: f64) -> AppResult<AirQualityData> {
        validate_coordinates(lat, lon)?;
        let lat_str = format_coord(lat);
        let lon_str = format_coord(lon);

        let req = self.client.get(&self.air_quality_base).query(&[
            ("latitude", lat_str.as_str()),
            ("longitude", lon_str.as_str()),
            ("current", AIR_QUALITY_FIELDS),
            ("timezone", "auto"),
        ]);

        let body = self
            .send_request_text(req, "Open-Meteo 空气质量服务")
            .await?;
        parse_air_quality_json(&body)
    }

    pub async fn search_cities(
        &self,
        query: &str,
        language: Option<&str>,
    ) -> AppResult<Vec<CitySearchResult>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("搜索关键词不能为空".to_string()));
        }

        let primary_lang = normalize_geocoding_language(language);
        let results = self.search_cities_with_lang(trimmed, primary_lang).await?;

        if results.is_empty()
            && primary_lang == "zh"
            && trimmed.chars().any(|c| c.is_ascii_alphabetic())
        {
            return self.search_cities_with_lang(trimmed, "en").await;
        }

        Ok(results)
    }

    async fn search_cities_with_lang(
        &self,
        trimmed_query: &str,
        lang: &str,
    ) -> AppResult<Vec<CitySearchResult>> {
        let req = self.client.get(&self.geocoding_base).query(&[
            ("name", trimmed_query),
            ("count", "12"),
            ("language", lang),
            ("format", "json"),
        ]);

        let body = self
            .send_request_text(req, "Open-Meteo 地理编码服务")
            .await?;
        parse_geocoding_json(&body)
    }

    pub async fn fetch_historical(
        &self,
        lat: f64,
        lon: f64,
        start_date: &str,
        end_date: &str,
    ) -> AppResult<Vec<HistoricalWeatherDay>> {
        validate_coordinates(lat, lon)?;
        let today = Local::now().date_naive();
        let (start, end) = validate_historical_date_range(start_date, end_date, today)?;

        let lat_str = format_coord(lat);
        let lon_str = format_coord(lon);
        let start_str = start.format("%Y-%m-%d").to_string();
        let end_str = end.format("%Y-%m-%d").to_string();

        let req = self.client.get(&self.archive_base).query(&[
            ("latitude", lat_str.as_str()),
            ("longitude", lon_str.as_str()),
            ("start_date", start_str.as_str()),
            ("end_date", end_str.as_str()),
            ("daily", HISTORICAL_DAILY_FIELDS),
            ("timezone", "auto"),
        ]);

        let body = self
            .send_request_text(req, "Open-Meteo 历史气象档案服务")
            .await?;
        parse_historical_json(&body)
    }

    async fn send_request_text(
        &self,
        req: reqwest::RequestBuilder,
        service_name: &str,
    ) -> AppResult<String> {
        let response = req.send().await?;
        let status = response.status();
        let body = response.text().await?;

        if !status.is_success() {
            let reason = serde_json::from_str::<RawOpenMeteoError>(&body)
                .ok()
                .filter(|e| e.error.unwrap_or(true))
                .and_then(|e| e.reason)
                .filter(|r| !r.trim().is_empty());

            let msg = match reason {
                Some(reason) => format!("{} 返回错误 ({}): {}", service_name, status.as_u16(), reason),
                None => format!("{} 返回异常状态码 HTTP {}", service_name, status.as_u16()),
            };
            return Err(AppError::ExternalService(msg));
        }

        Ok(body)
    }
}

pub(crate) fn validate_coordinates(lat: f64, lon: f64) -> AppResult<()> {
    if !lat.is_finite() || !(-90.0..=90.0).contains(&lat) {
        return Err(AppError::Validation(format!(
            "纬度超出有效范围 (-90 ~ 90): {}",
            lat
        )));
    }
    if !lon.is_finite() || !(-180.0..=180.0).contains(&lon) {
        return Err(AppError::Validation(format!(
            "经度超出有效范围 (-180 ~ 180): {}",
            lon
        )));
    }
    Ok(())
}

pub(crate) fn format_coord(value: f64) -> String {
    let rounded = (value * 10_000.0).round() / 10_000.0;
    let normalized = if rounded == 0.0 { 0.0 } else { rounded };
    format!("{:.4}", normalized)
}

pub(crate) fn normalize_geocoding_language(language: Option<&str>) -> &'static str {
    match language.map(|l| l.trim().to_ascii_lowercase()) {
        Some(ref l) if l.starts_with("en") => "en",
        _ => "zh",
    }
}

pub(crate) fn validate_historical_date_range(
    start_date: &str,
    end_date: &str,
    today: NaiveDate,
) -> AppResult<(NaiveDate, NaiveDate)> {
    let start = NaiveDate::parse_from_str(start_date.trim(), "%Y-%m-%d").map_err(|_| {
        AppError::Validation(format!(
            "开始日期格式无效 ({})，请使用 YYYY-MM-DD 格式",
            start_date
        ))
    })?;

    let end = NaiveDate::parse_from_str(end_date.trim(), "%Y-%m-%d").map_err(|_| {
        AppError::Validation(format!(
            "结束日期格式无效 ({})，请使用 YYYY-MM-DD 格式",
            end_date
        ))
    })?;

    if start > end {
        return Err(AppError::Validation(format!(
            "开始日期 ({}) 不能晚于结束日期 ({})",
            start, end
        )));
    }

    if start > today || end > today {
        return Err(AppError::Validation(format!(
            "历史天气查询不支持未来日期，日期不能晚于今天 ({})",
            today
        )));
    }

    let min_date = NaiveDate::from_ymd_opt(1940, 1, 1).expect("1940-01-01 is a valid NaiveDate");
    if start < min_date {
        return Err(AppError::Validation(
            "Open-Meteo 历史气象数据仅支持 1940-01-01 及之后的日期".to_string(),
        ));
    }

    Ok((start, end))
}

#[derive(Debug, Deserialize)]
struct RawOpenMeteoError {
    error: Option<bool>,
    reason: Option<String>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(untagged)]
enum IntOrBool {
    Bool(bool),
    Int(i64),
    Float(f64),
}

impl IntOrBool {
    fn as_bool(self) -> bool {
        match self {
            IntOrBool::Bool(b) => b,
            IntOrBool::Int(i) => i != 0,
            IntOrBool::Float(f) => f != 0.0 && f.is_finite(),
        }
    }
}

#[derive(Debug, Deserialize)]
struct RawForecastResponse {
    error: Option<bool>,
    reason: Option<String>,
    timezone: Option<String>,
    utc_offset_seconds: Option<i32>,
    current: Option<RawCurrentWeather>,
    hourly: Option<RawHourlyForecast>,
    daily: Option<RawDailyForecast>,
}

#[derive(Debug, Deserialize)]
struct RawCurrentWeather {
    time: Option<String>,
    temperature_2m: Option<f64>,
    apparent_temperature: Option<f64>,
    relative_humidity_2m: Option<f64>,
    precipitation: Option<f64>,
    rain: Option<f64>,
    showers: Option<f64>,
    snowfall: Option<f64>,
    weather_code: Option<i32>,
    cloud_cover: Option<f64>,
    pressure_msl: Option<f64>,
    wind_speed_10m: Option<f64>,
    wind_direction_10m: Option<f64>,
    wind_gusts_10m: Option<f64>,
    visibility: Option<f64>,
    uv_index: Option<f64>,
    is_day: Option<IntOrBool>,
}

#[derive(Debug, Deserialize)]
struct RawHourlyForecast {
    time: Option<Vec<Option<String>>>,
    temperature_2m: Option<Vec<Option<f64>>>,
    apparent_temperature: Option<Vec<Option<f64>>>,
    precipitation_probability: Option<Vec<Option<f64>>>,
    precipitation: Option<Vec<Option<f64>>>,
    weather_code: Option<Vec<Option<i32>>>,
    wind_speed_10m: Option<Vec<Option<f64>>>,
    wind_direction_10m: Option<Vec<Option<f64>>>,
    relative_humidity_2m: Option<Vec<Option<f64>>>,
    uv_index: Option<Vec<Option<f64>>>,
    visibility: Option<Vec<Option<f64>>>,
    is_day: Option<Vec<Option<IntOrBool>>>,
}

#[derive(Debug, Deserialize)]
struct RawDailyForecast {
    time: Option<Vec<Option<String>>>,
    weather_code: Option<Vec<Option<i32>>>,
    temperature_2m_max: Option<Vec<Option<f64>>>,
    temperature_2m_min: Option<Vec<Option<f64>>>,
    sunrise: Option<Vec<Option<String>>>,
    sunset: Option<Vec<Option<String>>>,
    uv_index_max: Option<Vec<Option<f64>>>,
    precipitation_sum: Option<Vec<Option<f64>>>,
    precipitation_probability_max: Option<Vec<Option<f64>>>,
    wind_speed_10m_max: Option<Vec<Option<f64>>>,
    wind_direction_10m_dominant: Option<Vec<Option<f64>>>,
}

#[derive(Debug, Deserialize)]
struct RawAirQualityResponse {
    error: Option<bool>,
    reason: Option<String>,
    current: Option<RawAirQualityCurrent>,
}

#[derive(Debug, Deserialize)]
struct RawAirQualityCurrent {
    time: Option<String>,
    european_aqi: Option<f64>,
    us_aqi: Option<f64>,
    pm2_5: Option<f64>,
    pm10: Option<f64>,
    carbon_monoxide: Option<f64>,
    nitrogen_dioxide: Option<f64>,
    ozone: Option<f64>,
    uv_index: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct RawGeocodingResponse {
    error: Option<bool>,
    reason: Option<String>,
    results: Option<Vec<RawGeocodingItem>>,
}

#[derive(Debug, Deserialize)]
struct RawGeocodingItem {
    name: Option<String>,
    country: Option<String>,
    country_code: Option<String>,
    admin1: Option<String>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    timezone: Option<String>,
    population: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct RawHistoricalResponse {
    error: Option<bool>,
    reason: Option<String>,
    daily: Option<RawHistoricalDaily>,
}

#[derive(Debug, Deserialize)]
struct RawHistoricalDaily {
    time: Option<Vec<Option<String>>>,
    weather_code: Option<Vec<Option<i32>>>,
    temperature_2m_max: Option<Vec<Option<f64>>>,
    temperature_2m_min: Option<Vec<Option<f64>>>,
    temperature_2m_mean: Option<Vec<Option<f64>>>,
    precipitation_sum: Option<Vec<Option<f64>>>,
    rain_sum: Option<Vec<Option<f64>>>,
    snowfall_sum: Option<Vec<Option<f64>>>,
    wind_speed_10m_max: Option<Vec<Option<f64>>>,
    sunrise: Option<Vec<Option<String>>>,
    sunset: Option<Vec<Option<String>>>,
}

fn finite_f64(val: Option<f64>) -> Option<f64> {
    val.filter(|v| v.is_finite())
}

fn get_opt_f64(vec: &Option<Vec<Option<f64>>>, idx: usize) -> Option<f64> {
    vec.as_ref()
        .and_then(|v| v.get(idx))
        .copied()
        .flatten()
        .filter(|v| v.is_finite())
}

fn get_opt_i32(vec: &Option<Vec<Option<i32>>>, idx: usize) -> Option<i32> {
    vec.as_ref().and_then(|v| v.get(idx)).copied().flatten()
}

fn get_opt_string(vec: &Option<Vec<Option<String>>>, idx: usize) -> Option<String> {
    vec.as_ref()
        .and_then(|v| v.get(idx))
        .and_then(|item| item.as_ref())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn get_opt_bool(vec: &Option<Vec<Option<IntOrBool>>>, idx: usize) -> Option<bool> {
    vec.as_ref()
        .and_then(|v| v.get(idx))
        .copied()
        .flatten()
        .map(IntOrBool::as_bool)
}

fn check_api_error(error: Option<bool>, reason: Option<String>, service: &str) -> AppResult<()> {
    if error.unwrap_or(false) {
        let detail = reason
            .filter(|r| !r.trim().is_empty())
            .unwrap_or_else(|| "未知错误".to_string());
        return Err(AppError::ExternalService(format!(
            "{} 报错: {}",
            service, detail
        )));
    }
    Ok(())
}

fn find_matching_hourly<'a>(
    hourly: &'a [HourlyForecastPoint],
    current_time: &str,
) -> Option<&'a HourlyForecastPoint> {
    if hourly.is_empty() {
        return None;
    }
    if let Some(exact) = hourly.iter().find(|h| h.time == current_time) {
        return Some(exact);
    }
    // Match ISO-8601 date+hour prefix "YYYY-MM-DDTHH" (13 ASCII bytes)
    if let Some(hour_prefix) = current_time.get(..13) {
        if let Some(matched) = hourly
            .iter()
            .find(|h| h.time.get(..13) == Some(hour_prefix))
        {
            return Some(matched);
        }
    }
    hourly.first()
}

pub(crate) fn parse_forecast_json(body: &str) -> AppResult<OpenMeteoForecastResult> {
    let raw: RawForecastResponse = serde_json::from_str(body)?;
    check_api_error(raw.error, raw.reason, "Open-Meteo 天气预报服务")?;

    let timezone = raw
        .timezone
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "UTC".to_string());
    let utc_offset_seconds = raw.utc_offset_seconds.unwrap_or(0);

    let hourly = if let Some(h) = raw.hourly {
        let times = h.time.unwrap_or_default();
        let mut points = Vec::with_capacity(times.len());
        for (i, time_opt) in times.into_iter().enumerate() {
            let Some(time) = time_opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
                continue;
            };
            points.push(HourlyForecastPoint {
                time,
                temperature_2m: get_opt_f64(&h.temperature_2m, i).unwrap_or(0.0),
                apparent_temperature: get_opt_f64(&h.apparent_temperature, i),
                precipitation_probability: get_opt_f64(&h.precipitation_probability, i),
                precipitation: get_opt_f64(&h.precipitation, i),
                weather_code: get_opt_i32(&h.weather_code, i).unwrap_or(0),
                wind_speed_10m: get_opt_f64(&h.wind_speed_10m, i),
                wind_direction_10m: get_opt_f64(&h.wind_direction_10m, i),
                relative_humidity_2m: get_opt_f64(&h.relative_humidity_2m, i),
                uv_index: get_opt_f64(&h.uv_index, i),
                visibility: get_opt_f64(&h.visibility, i),
                is_day: get_opt_bool(&h.is_day, i).unwrap_or(true),
            });
        }
        points
    } else {
        Vec::new()
    };

    let daily = if let Some(d) = raw.daily {
        let dates = d.time.unwrap_or_default();
        let mut points = Vec::with_capacity(dates.len());
        for (i, date_opt) in dates.into_iter().enumerate() {
            let Some(date) = date_opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
                continue;
            };
            let max_opt = get_opt_f64(&d.temperature_2m_max, i);
            let min_opt = get_opt_f64(&d.temperature_2m_min, i);
            let temperature_2m_max = max_opt.or(min_opt).unwrap_or(0.0);
            let temperature_2m_min = min_opt.or(max_opt).unwrap_or(0.0);

            points.push(DailyForecastPoint {
                date,
                weather_code: get_opt_i32(&d.weather_code, i).unwrap_or(0),
                temperature_2m_max,
                temperature_2m_min,
                sunrise: get_opt_string(&d.sunrise, i),
                sunset: get_opt_string(&d.sunset, i),
                uv_index_max: get_opt_f64(&d.uv_index_max, i),
                precipitation_sum: get_opt_f64(&d.precipitation_sum, i),
                precipitation_probability_max: get_opt_f64(&d.precipitation_probability_max, i),
                wind_speed_10m_max: get_opt_f64(&d.wind_speed_10m_max, i),
                wind_direction_10m_dominant: get_opt_f64(&d.wind_direction_10m_dominant, i),
            });
        }
        points
    } else {
        Vec::new()
    };

    let raw_current = raw.current.ok_or_else(|| {
        AppError::ExternalService("Open-Meteo 响应缺少 current 当前天气数据".to_string())
    })?;

    let current_time = raw_current
        .time
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    let matched_hourly = find_matching_hourly(&hourly, &current_time);

    let temperature_2m = finite_f64(raw_current.temperature_2m)
        .or_else(|| matched_hourly.map(|h| h.temperature_2m))
        .unwrap_or(0.0);
    let apparent_temperature =
        finite_f64(raw_current.apparent_temperature).unwrap_or(temperature_2m);
    let relative_humidity_2m = finite_f64(raw_current.relative_humidity_2m)
        .or_else(|| matched_hourly.and_then(|h| h.relative_humidity_2m))
        .unwrap_or(0.0);
    let wind_speed_10m = finite_f64(raw_current.wind_speed_10m)
        .or_else(|| matched_hourly.and_then(|h| h.wind_speed_10m))
        .unwrap_or(0.0);
    let wind_direction_10m = finite_f64(raw_current.wind_direction_10m)
        .or_else(|| matched_hourly.and_then(|h| h.wind_direction_10m))
        .unwrap_or(0.0);
    let wind_gusts_10m = finite_f64(raw_current.wind_gusts_10m).unwrap_or(wind_speed_10m);

    let visibility = finite_f64(raw_current.visibility)
        .or_else(|| matched_hourly.and_then(|h| h.visibility));
    let uv_index = finite_f64(raw_current.uv_index)
        .or_else(|| matched_hourly.and_then(|h| h.uv_index));

    let current = CurrentWeather {
        time: current_time,
        temperature_2m,
        apparent_temperature,
        relative_humidity_2m,
        precipitation: finite_f64(raw_current.precipitation).unwrap_or(0.0),
        rain: finite_f64(raw_current.rain).unwrap_or(0.0),
        showers: finite_f64(raw_current.showers).unwrap_or(0.0),
        snowfall: finite_f64(raw_current.snowfall).unwrap_or(0.0),
        weather_code: raw_current
            .weather_code
            .or_else(|| matched_hourly.map(|h| h.weather_code))
            .unwrap_or(0),
        cloud_cover: finite_f64(raw_current.cloud_cover).unwrap_or(0.0),
        pressure_msl: finite_f64(raw_current.pressure_msl).unwrap_or(1013.25),
        wind_speed_10m,
        wind_direction_10m,
        wind_gusts_10m,
        visibility,
        uv_index,
        is_day: raw_current
            .is_day
            .map(IntOrBool::as_bool)
            .or_else(|| matched_hourly.map(|h| h.is_day))
            .unwrap_or(true),
    };

    Ok(OpenMeteoForecastResult {
        timezone,
        utc_offset_seconds,
        current,
        hourly,
        daily,
    })
}

pub(crate) fn parse_air_quality_json(body: &str) -> AppResult<AirQualityData> {
    let raw: RawAirQualityResponse = serde_json::from_str(body)?;
    check_api_error(raw.error, raw.reason, "Open-Meteo 空气质量服务")?;

    let current = raw.current.ok_or_else(|| {
        AppError::ExternalService("Open-Meteo 空气质量响应缺少 current 数据".to_string())
    })?;

    let time = current
        .time
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    Ok(AirQualityData {
        time,
        european_aqi: finite_f64(current.european_aqi),
        us_aqi: finite_f64(current.us_aqi),
        pm2_5: finite_f64(current.pm2_5),
        pm10: finite_f64(current.pm10),
        carbon_monoxide: finite_f64(current.carbon_monoxide),
        nitrogen_dioxide: finite_f64(current.nitrogen_dioxide),
        ozone: finite_f64(current.ozone),
        uv_index: finite_f64(current.uv_index),
        data_source: AIR_QUALITY_DATA_SOURCE.to_string(),
    })
}

pub(crate) fn parse_geocoding_json(body: &str) -> AppResult<Vec<CitySearchResult>> {
    let raw: RawGeocodingResponse = serde_json::from_str(body)?;
    check_api_error(raw.error, raw.reason, "Open-Meteo 地理编码服务")?;

    let Some(items) = raw.results else {
        return Ok(Vec::new());
    };

    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let Some(name) = item
            .name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let (Some(latitude), Some(longitude)) =
            (finite_f64(item.latitude), finite_f64(item.longitude))
        else {
            continue;
        };
        if !(-90.0..=90.0).contains(&latitude) || !(-180.0..=180.0).contains(&longitude) {
            continue;
        }

        out.push(CitySearchResult {
            name,
            local_name: None,
            country: item.country.map(|s| s.trim().to_string()).unwrap_or_default(),
            country_code: item
                .country_code
                .map(|s| s.trim().to_uppercase())
                .unwrap_or_default(),
            admin1: item.admin1.map(|s| s.trim().to_string()).unwrap_or_default(),
            latitude,
            longitude,
            timezone: item
                .timezone
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "UTC".to_string()),
            population: item.population,
        });
    }

    Ok(out)
}

pub(crate) fn parse_historical_json(body: &str) -> AppResult<Vec<HistoricalWeatherDay>> {
    let raw: RawHistoricalResponse = serde_json::from_str(body)?;
    check_api_error(raw.error, raw.reason, "Open-Meteo 历史气象档案服务")?;

    let Some(daily) = raw.daily else {
        return Ok(Vec::new());
    };
    let dates = daily.time.unwrap_or_default();
    let mut out = Vec::with_capacity(dates.len());

    for (i, date_opt) in dates.into_iter().enumerate() {
        let Some(date) = date_opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
            continue;
        };
        out.push(HistoricalWeatherDay {
            date,
            temp_max: get_opt_f64(&daily.temperature_2m_max, i),
            temp_min: get_opt_f64(&daily.temperature_2m_min, i),
            temp_mean: get_opt_f64(&daily.temperature_2m_mean, i),
            precipitation_sum: get_opt_f64(&daily.precipitation_sum, i),
            rain_sum: get_opt_f64(&daily.rain_sum, i),
            snowfall_sum: get_opt_f64(&daily.snowfall_sum, i),
            wind_speed_max: get_opt_f64(&daily.wind_speed_10m_max, i),
            weather_code: get_opt_i32(&daily.weather_code, i),
            sunrise: get_opt_string(&daily.sunrise, i),
            sunset: get_opt_string(&daily.sunset, i),
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        });
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn test_parse_forecast_with_hourly_fallback_for_null_visibility_and_uv() {
        let json = r#"{
            "timezone": "Asia/Shanghai",
            "utc_offset_seconds": 28800,
            "current": {
                "time": "2026-12-29T13:15",
                "temperature_2m": 3.5,
                "apparent_temperature": 0.2,
                "relative_humidity_2m": 35,
                "precipitation": 0.0,
                "rain": 0.0,
                "showers": 0.0,
                "snowfall": 0.0,
                "weather_code": 1,
                "cloud_cover": 20,
                "pressure_msl": 1024.5,
                "wind_speed_10m": 8.4,
                "wind_direction_10m": 180,
                "wind_gusts_10m": 14.0,
                "visibility": null,
                "uv_index": null,
                "is_day": 1
            },
            "hourly": {
                "time": ["2026-12-29T12:00", "2026-12-29T13:00"],
                "temperature_2m": [2.8, 3.6],
                "apparent_temperature": [-0.5, null],
                "precipitation_probability": [0, 10],
                "precipitation": [0.0, null],
                "weather_code": [0, 1],
                "wind_speed_10m": [6.0, 8.5],
                "wind_direction_10m": [170, null],
                "relative_humidity_2m": [38, 35],
                "uv_index": [2.1, 2.75],
                "visibility": [15000.0, 21000.0],
                "is_day": [1, 1]
            },
            "daily": {
                "time": ["2026-12-29"],
                "weather_code": [1],
                "temperature_2m_max": [5.0],
                "temperature_2m_min": [-4.0],
                "sunrise": ["2026-12-29T07:35"],
                "sunset": ["2026-12-29T16:57"],
                "uv_index_max": [2.8],
                "precipitation_sum": [0.0],
                "precipitation_probability_max": [10],
                "wind_speed_10m_max": [12.3],
                "wind_direction_10m_dominant": [185]
            }
        }"#;

        let parsed = parse_forecast_json(json).expect("forecast JSON should parse");
        assert_eq!(parsed.timezone, "Asia/Shanghai");
        assert_eq!(parsed.utc_offset_seconds, 28800);
        assert_eq!(parsed.current.visibility, Some(21000.0));
        assert_eq!(parsed.current.uv_index, Some(2.75));
        assert!(parsed.current.is_day);
        assert_eq!(parsed.hourly.len(), 2);
        assert_eq!(parsed.hourly[1].apparent_temperature, None);
        assert_eq!(parsed.hourly[1].wind_direction_10m, None);
        assert_eq!(parsed.daily.len(), 1);
        assert_eq!(parsed.daily[0].sunrise.as_deref(), Some("2026-12-29T07:35"));
    }

    #[test]
    fn test_parse_forecast_handles_missing_optional_fields_and_null_arrays() {
        let json = r#"{
            "current": {
                "time": "2026-12-29T20:00",
                "temperature_2m": null,
                "apparent_temperature": null,
                "relative_humidity_2m": null,
                "precipitation": null,
                "rain": null,
                "showers": null,
                "snowfall": null,
                "weather_code": null,
                "cloud_cover": null,
                "pressure_msl": null,
                "wind_speed_10m": null,
                "wind_direction_10m": null,
                "wind_gusts_10m": null,
                "is_day": 0
            },
            "hourly": {
                "time": ["2026-12-29T20:00", null, "2026-12-29T21:00"],
                "temperature_2m": [1.5],
                "weather_code": [3]
            },
            "daily": {
                "time": ["2026-12-29"],
                "temperature_2m_max": [null],
                "temperature_2m_min": [-2.0]
            }
        }"#;

        let parsed = parse_forecast_json(json).expect("defensive forecast parsing should succeed");
        assert_eq!(parsed.timezone, "UTC");
        assert_eq!(parsed.utc_offset_seconds, 0);
        // Falls back to matched hourly temperature & weather_code
        assert_eq!(parsed.current.temperature_2m, 1.5);
        assert_eq!(parsed.current.apparent_temperature, 1.5);
        assert_eq!(parsed.current.weather_code, 3);
        assert_eq!(parsed.current.pressure_msl, 1013.25);
        assert!(!parsed.current.is_day);
        assert_eq!(parsed.current.visibility, None);
        assert_eq!(parsed.current.uv_index, None);
        // Null timestamp skipped without panic; shorter arrays handled safely
        assert_eq!(parsed.hourly.len(), 2);
        assert_eq!(parsed.hourly[1].temperature_2m, 0.0);
        assert_eq!(parsed.daily.len(), 1);
        assert_eq!(parsed.daily[0].temperature_2m_max, -2.0);
        assert_eq!(parsed.daily[0].temperature_2m_min, -2.0);
    }

    #[test]
    fn test_parse_forecast_rejects_api_error_response() {
        let json = r#"{"error": true, "reason": "Latitude must be in range of -90 to 90"}"#;
        let err = parse_forecast_json(json).expect_err("API error must fail");
        assert!(matches!(err, AppError::ExternalService(_)));
    }

    #[test]
    fn test_parse_air_quality_with_nulls() {
        let json = r#"{
            "current": {
                "time": "2026-12-29T13:00",
                "european_aqi": 42,
                "us_aqi": null,
                "pm2_5": 12.4,
                "pm10": null,
                "carbon_monoxide": 310.0,
                "nitrogen_dioxide": null,
                "ozone": 48.0,
                "uv_index": 1.2
            }
        }"#;

        let aqi = parse_air_quality_json(json).expect("air quality JSON should parse");
        assert_eq!(aqi.european_aqi, Some(42.0));
        assert_eq!(aqi.us_aqi, None);
        assert_eq!(aqi.pm2_5, Some(12.4));
        assert_eq!(aqi.pm10, None);
        assert_eq!(aqi.uv_index, Some(1.2));
        assert_eq!(aqi.data_source, AIR_QUALITY_DATA_SOURCE);
    }

    #[test]
    fn test_parse_geocoding_missing_optional_fields() {
        let empty_json = r#"{"generationtime_ms": 0.2}"#;
        let empty = parse_geocoding_json(empty_json).expect("empty geocoding should return empty vec");
        assert!(empty.is_empty());

        let partial_json = r#"{
            "results": [
                {
                    "name": "上海",
                    "latitude": 31.2304,
                    "longitude": 121.4737,
                    "country_code": "cn"
                },
                {
                    "name": "",
                    "latitude": 0.0,
                    "longitude": 0.0
                }
            ]
        }"#;

        let cities = parse_geocoding_json(partial_json).expect("partial geocoding should parse");
        assert_eq!(cities.len(), 1);
        assert_eq!(cities[0].name, "上海");
        assert_eq!(cities[0].country_code, "CN");
        assert_eq!(cities[0].country, "");
        assert_eq!(cities[0].admin1, "");
        assert_eq!(cities[0].timezone, "UTC");
        assert_eq!(cities[0].population, None);
    }

    #[test]
    fn test_parse_historical_with_nulls_marks_data_source() {
        let json = r#"{
            "daily": {
                "time": ["2025-01-01", "2025-01-02"],
                "weather_code": [3, null],
                "temperature_2m_max": [4.2, null],
                "temperature_2m_min": [-2.1, -3.5],
                "temperature_2m_mean": [1.0, null],
                "precipitation_sum": [0.0, 1.4],
                "rain_sum": [0.0, null],
                "snowfall_sum": [0.0, 0.2],
                "wind_speed_10m_max": [11.0],
                "sunrise": ["2025-01-01T07:36", null],
                "sunset": ["2025-01-01T17:00"]
            }
        }"#;

        let days = parse_historical_json(json).expect("historical JSON should parse");
        assert_eq!(days.len(), 2);
        assert_eq!(days[0].data_source, "open_meteo_historical_reanalysis");
        assert_eq!(days[1].data_source, "open_meteo_historical_reanalysis");
        assert_eq!(days[1].temp_max, None);
        assert_eq!(days[1].wind_speed_max, None);
        assert_eq!(days[1].sunrise, None);
        assert_eq!(days[1].sunset, None);
    }

    #[test]
    fn test_validate_historical_date_range() {
        let today = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();

        // Valid range & single day
        assert!(validate_historical_date_range("2026-06-01", "2026-06-15", today).is_ok());
        assert!(validate_historical_date_range("2026-06-10", "2026-06-10", today).is_ok());

        // Start > End
        let err = validate_historical_date_range("2026-06-12", "2026-06-10", today)
            .expect_err("start > end must fail");
        assert!(matches!(err, AppError::Validation(_)));

        // Future end date
        let err = validate_historical_date_range("2026-06-10", "2026-06-16", today)
            .expect_err("future end_date must fail");
        assert!(matches!(err, AppError::Validation(_)));

        // Future start date
        let err = validate_historical_date_range("2026-07-01", "2026-07-05", today)
            .expect_err("future start_date must fail");
        assert!(matches!(err, AppError::Validation(_)));

        // Malformed format
        let err = validate_historical_date_range("2026/06/01", "2026-06-10", today)
            .expect_err("invalid format must fail");
        assert!(matches!(err, AppError::Validation(_)));

        // Pre-1940
        let err = validate_historical_date_range("1939-12-31", "1940-01-02", today)
            .expect_err("pre-1940 must fail");
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[test]
    fn test_coordinate_formatting_and_validation() {
        assert_eq!(format_coord(39.9042123), "39.9042");
        assert_eq!(format_coord(-0.00001), "0.0000");
        assert!(validate_coordinates(39.9, 116.4).is_ok());
        assert!(matches!(
            validate_coordinates(91.0, 0.0),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            validate_coordinates(0.0, f64::NAN),
            Err(AppError::Validation(_))
        ));
    }

    #[tokio::test]
    async fn test_search_cities_rejects_empty_query() {
        let provider = OpenMeteoProvider::new();
        let err = provider
            .search_cities("   ", Some("zh"))
            .await
            .expect_err("whitespace query must be rejected");
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[tokio::test]
    async fn test_search_cities_auto_retries_en_for_latin_query() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 4096];
                let n = socket.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);

                let body = if req.contains("language=zh") {
                    r#"{"generationtime_ms":0.1}"#
                } else {
                    r#"{"results":[{"name":"Zurich","country":"Switzerland","country_code":"CH","admin1":"Zurich","latitude":47.3769,"longitude":8.5417,"timezone":"Europe/Zurich","population":434008}]}"#
                };

                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                socket.write_all(response.as_bytes()).await.unwrap();
            }
        });

        let base = format!("http://{}/search", addr);
        let provider = OpenMeteoProvider::with_base_urls(&base, &base, &base, &base);
        let results = provider
            .search_cities("Zurich", Some("zh-CN"))
            .await
            .expect("fallback search should succeed");

        server.await.unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Zurich");
        assert_eq!(results[0].country_code, "CH");
    }

    #[tokio::test]
    async fn test_fetch_forecast_sends_expected_query_params_via_with_base_urls() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = socket.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();

            let body = r#"{
                "timezone": "Asia/Shanghai",
                "utc_offset_seconds": 28800,
                "current": {
                    "time": "2026-12-29T13:00",
                    "temperature_2m": 4.2,
                    "apparent_temperature": 1.1,
                    "relative_humidity_2m": 30,
                    "precipitation": 0.0,
                    "rain": 0.0,
                    "showers": 0.0,
                    "snowfall": 0.0,
                    "weather_code": 0,
                    "cloud_cover": 5,
                    "pressure_msl": 1025.0,
                    "wind_speed_10m": 5.2,
                    "wind_direction_10m": 120,
                    "wind_gusts_10m": 9.8,
                    "visibility": 20000.0,
                    "uv_index": 2.4,
                    "is_day": 1
                },
                "hourly": { "time": [] },
                "daily": { "time": [] }
            }"#;

            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            socket.write_all(response.as_bytes()).await.unwrap();
            req
        });

        let base = format!("http://{}/forecast", addr);
        let provider = OpenMeteoProvider::with_base_urls(&base, &base, &base, &base);
        let res = provider
            .fetch_forecast(39.9042456, 116.4073987)
            .await
            .expect("mock forecast should succeed");

        let captured_req = server.await.unwrap();
        assert!(captured_req.contains("latitude=39.9042"));
        assert!(captured_req.contains("longitude=116.4074"));
        assert!(captured_req.contains("forecast_hours=48"));
        assert!(captured_req.contains("forecast_days=16"));
        assert!(captured_req.contains("timezone=auto"));
        assert_eq!(res.current.temperature_2m, 4.2);
        assert_eq!(res.current.visibility, Some(20000.0));
        assert_eq!(res.current.uv_index, Some(2.4));
    }
}
