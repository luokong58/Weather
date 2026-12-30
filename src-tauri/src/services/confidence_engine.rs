use std::collections::{BTreeMap, HashMap};
use std::time::{Duration, Instant};

use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::models::{
    City, ConfidenceReport, DataSourceStatusRecord, EnsembleSpreadPoint,
    ForecastVerificationRecord, HistoricalWeatherDay, ModelComparisonPoint,
};

pub const USER_AGENT: &str = "WeatherDesktop/2.0.0";
pub const REQUEST_TIMEOUT_SECS: u64 = 12;

pub const DEFAULT_MULTI_MODEL_BASE: &str = "https://api.open-meteo.com/v1/forecast";
pub const DEFAULT_ENSEMBLE_BASE: &str = "https://ensemble-api.open-meteo.com/v1/ensemble";
pub const OBSERVATION_SOURCE_REANALYSIS: &str = "open_meteo_historical_reanalysis";

pub const AGREEMENT_HIGH: &str = "多模型高度一致（温差 < 1.2°C）";
pub const AGREEMENT_MEDIUM: &str = "多模型中等一致（温差 1.2~2.5°C）";
pub const AGREEMENT_LOW: &str = "多模型存在分歧（温差 > 2.5°C）";
pub const AGREEMENT_NONE: &str = "暂无多模型对比数据";

pub const SCIENTIFIC_DISCLAIMER: &str = "科学说明：多模型一致性与集合离散度仅反映不同数值天气模型间的分歧程度，不等同于预报准确率；真实误差需通过历史预报归档与后续观测的持续验证（MAE）逐步评估，本软件绝不伪造置信度评分。";

#[derive(Debug, Clone)]
pub struct ConfidenceEngine {
    client: reqwest::Client,
    multi_model_base: String,
    ensemble_base: String,
}

impl Default for ConfidenceEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl ConfidenceEngine {
    pub fn new() -> Self {
        Self::with_base_urls(DEFAULT_MULTI_MODEL_BASE, DEFAULT_ENSEMBLE_BASE)
    }

    pub fn with_base_urls(
        multi_model_base: impl Into<String>,
        ensemble_base: impl Into<String>,
    ) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .user_agent(USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            multi_model_base: multi_model_base.into(),
            ensemble_base: ensemble_base.into(),
        }
    }

    /// Fetches a 3-day hourly multi-model comparison (ECMWF IFS 0.25°, GFS Seamless, ICON Seamless)
    /// and returns `(points, latency_ms)`.
    pub async fn fetch_multi_model_comparison(
        &self,
        lat: f64,
        lon: f64,
    ) -> AppResult<(Vec<ModelComparisonPoint>, i64)> {
        validate_coordinates(lat, lon)?;
        let lat_str = format_coord(lat);
        let lon_str = format_coord(lon);

        let url = format!(
            "{}?latitude={}&longitude={}&hourly=temperature_2m,precipitation_probability&forecast_days=3&models=ecmwf_ifs025,gfs_seamless,icon_seamless&timezone=auto",
            self.multi_model_base, lat_str, lon_str
        );

        let started = Instant::now();
        let body = self
            .send_get_text(&url, "Open-Meteo 多模型对比服务")
            .await?;
        let latency_ms = started.elapsed().as_millis() as i64;
        let points = parse_multi_model_json(&body)?;

        Ok((points, latency_ms))
    }

    /// Fetches a 3-day hourly ensemble forecast (`icon_seamless`) and computes
    /// per-hour sorted P10, median, P90, and sample standard deviation across all members.
    /// Returns `(points, member_count, latency_ms)`.
    pub async fn fetch_ensemble_spread(
        &self,
        lat: f64,
        lon: f64,
    ) -> AppResult<(Vec<EnsembleSpreadPoint>, usize, i64)> {
        validate_coordinates(lat, lon)?;
        let lat_str = format_coord(lat);
        let lon_str = format_coord(lon);

        let url = format!(
            "{}?latitude={}&longitude={}&hourly=temperature_2m&forecast_days=3&models=icon_seamless&timezone=auto",
            self.ensemble_base, lat_str, lon_str
        );

        let started = Instant::now();
        let body = self
            .send_get_text(&url, "Open-Meteo 集合预报服务")
            .await?;
        let latency_ms = started.elapsed().as_millis() as i64;
        let (points, member_count) = parse_ensemble_json(&body)?;

        Ok((points, member_count, latency_ms))
    }

    async fn send_get_text(&self, url: &str, service_name: &str) -> AppResult<String> {
        let response = self.client.get(url).send().await?;
        let status = response.status();
        let body = response.text().await?;

        if !status.is_success() {
            let reason = serde_json::from_str::<RawApiError>(&body)
                .ok()
                .filter(|e| e.error.unwrap_or(true))
                .and_then(|e| e.reason)
                .filter(|r| !r.trim().is_empty());

            let msg = match reason {
                Some(reason) => {
                    format!("{} 返回错误 ({}): {}", service_name, status.as_u16(), reason)
                }
                None => format!("{} 返回异常状态码 HTTP {}", service_name, status.as_u16()),
            };
            return Err(AppError::ExternalService(msg));
        }

        Ok(body)
    }
}

#[derive(Debug, Deserialize)]
struct RawApiError {
    error: Option<bool>,
    reason: Option<String>,
}

fn validate_coordinates(lat: f64, lon: f64) -> AppResult<()> {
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

fn format_coord(value: f64) -> String {
    let rounded = (value * 10_000.0).round() / 10_000.0;
    let normalized = if rounded == 0.0 { 0.0 } else { rounded };
    format!("{:.4}", normalized)
}

fn round2(val: f64) -> f64 {
    let r = (val * 100.0).round() / 100.0;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

fn finite_opt(val: Option<f64>) -> Option<f64> {
    val.filter(|v| v.is_finite())
}

fn city_display_name(city: &City) -> String {
    city.local_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(city.name.as_str())
        .to_string()
}

fn check_value_api_error(root: &Value, service_name: &str) -> AppResult<()> {
    if root.get("error").and_then(Value::as_bool).unwrap_or(false) {
        let reason = root
            .get("reason")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("未知错误");
        return Err(AppError::ExternalService(format!(
            "{} 报错: {}",
            service_name, reason
        )));
    }
    Ok(())
}

fn get_opt_f64_at(arr: Option<&Vec<Value>>, idx: usize) -> Option<f64> {
    arr.and_then(|v| v.get(idx))
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
}

pub(crate) fn parse_multi_model_json(body: &str) -> AppResult<Vec<ModelComparisonPoint>> {
    let root: Value = serde_json::from_str(body)?;
    check_value_api_error(&root, "Open-Meteo 多模型对比服务")?;

    let hourly = root
        .get("hourly")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            AppError::ExternalService("Open-Meteo 多模型响应缺少 hourly 数据".to_string())
        })?;

    let times = hourly
        .get("time")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            AppError::ExternalService("Open-Meteo 多模型响应缺少 hourly.time 数据".to_string())
        })?;

    let ecmwf_temps = hourly
        .get("temperature_2m_ecmwf_ifs025")
        .and_then(Value::as_array);
    let gfs_temps = hourly
        .get("temperature_2m_gfs_seamless")
        .and_then(Value::as_array);
    let icon_temps = hourly
        .get("temperature_2m_icon_seamless")
        .and_then(Value::as_array);

    let ecmwf_precips = hourly
        .get("precipitation_probability_ecmwf_ifs025")
        .and_then(Value::as_array);
    let gfs_precips = hourly
        .get("precipitation_probability_gfs_seamless")
        .and_then(Value::as_array);
    let icon_precips = hourly
        .get("precipitation_probability_icon_seamless")
        .and_then(Value::as_array);

    let mut points = Vec::with_capacity(times.len());

    for (idx, time_val) in times.iter().enumerate() {
        let Some(time) = time_val
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
        else {
            continue;
        };

        let ecmwf_temp = get_opt_f64_at(ecmwf_temps, idx);
        let gfs_temp = get_opt_f64_at(gfs_temps, idx);
        let icon_temp = get_opt_f64_at(icon_temps, idx);

        let ecmwf_precip_prob = get_opt_f64_at(ecmwf_precips, idx);
        let gfs_precip_prob = get_opt_f64_at(gfs_precips, idx);
        let icon_precip_prob = get_opt_f64_at(icon_precips, idx);

        let available_temps: Vec<f64> = [ecmwf_temp, gfs_temp, icon_temp]
            .into_iter()
            .flatten()
            .collect();

        if available_temps.is_empty()
            && ecmwf_precip_prob.is_none()
            && gfs_precip_prob.is_none()
            && icon_precip_prob.is_none()
        {
            continue;
        }

        let spread_temp = if available_temps.len() >= 2 {
            let max_t = available_temps
                .iter()
                .copied()
                .fold(f64::NEG_INFINITY, f64::max);
            let min_t = available_temps
                .iter()
                .copied()
                .fold(f64::INFINITY, f64::min);
            round2((max_t - min_t).max(0.0))
        } else {
            0.0
        };

        points.push(ModelComparisonPoint {
            time,
            ecmwf_temp,
            gfs_temp,
            icon_temp,
            spread_temp,
            ecmwf_precip_prob,
            gfs_precip_prob,
            icon_precip_prob,
        });
    }

    Ok(points)
}

fn percentile_sorted(sorted: &[f64], p: f64) -> f64 {
    debug_assert!(!sorted.is_empty());
    if sorted.len() == 1 {
        return sorted[0];
    }
    let rank = p.clamp(0.0, 1.0) * ((sorted.len() - 1) as f64);
    let lower = rank.floor() as usize;
    let upper = rank.ceil() as usize;
    if lower == upper {
        sorted[lower]
    } else {
        let frac = rank - (lower as f64);
        sorted[lower] + frac * (sorted[upper] - sorted[lower])
    }
}

fn sample_std_dev(values: &[f64]) -> f64 {
    if values.len() < 2 {
        return 0.0;
    }
    let n = values.len() as f64;
    let mean = values.iter().sum::<f64>() / n;
    let sum_sq_diff: f64 = values.iter().map(|v| (v - mean).powi(2)).sum();
    (sum_sq_diff / (n - 1.0)).sqrt()
}

pub(crate) fn parse_ensemble_json(body: &str) -> AppResult<(Vec<EnsembleSpreadPoint>, usize)> {
    let root: Value = serde_json::from_str(body)?;
    check_value_api_error(&root, "Open-Meteo 集合预报服务")?;

    let hourly = root
        .get("hourly")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            AppError::ExternalService("Open-Meteo 集合预报响应缺少 hourly 数据".to_string())
        })?;

    let times = hourly
        .get("time")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            AppError::ExternalService("Open-Meteo 集合预报响应缺少 hourly.time 数据".to_string())
        })?;

    // Collect all `temperature_2m_member*` arrays dynamically in deterministic key order.
    let mut member_keys: Vec<&String> = hourly
        .keys()
        .filter(|k| k.starts_with("temperature_2m_member"))
        .collect();
    member_keys.sort();

    let member_arrays: Vec<&Vec<Value>> = member_keys
        .into_iter()
        .filter_map(|k| hourly.get(k).and_then(Value::as_array))
        .collect();

    let member_count = member_arrays.len();
    if member_count == 0 {
        return Ok((Vec::new(), 0));
    }

    let mut points = Vec::with_capacity(times.len());
    let mut values_buf = Vec::with_capacity(member_count);

    for (idx, time_val) in times.iter().enumerate() {
        let Some(time) = time_val
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
        else {
            continue;
        };

        values_buf.clear();
        for arr in &member_arrays {
            if let Some(val) = arr.get(idx).and_then(Value::as_f64) {
                if val.is_finite() {
                    values_buf.push(val);
                }
            }
        }

        if values_buf.is_empty() {
            continue;
        }

        values_buf.sort_by(f64::total_cmp);
        let p10_temp = round2(percentile_sorted(&values_buf, 0.10));
        let median_temp = round2(percentile_sorted(&values_buf, 0.50));
        let p90_temp = round2(percentile_sorted(&values_buf, 0.90));
        let std_dev_temp = round2(sample_std_dev(&values_buf));

        points.push(EnsembleSpreadPoint {
            time,
            p10_temp,
            median_temp,
            p90_temp,
            std_dev_temp,
            member_count: values_buf.len(),
        });
    }

    Ok((points, member_count))
}

fn parse_date_from_timestamp(ts: &str) -> Option<NaiveDate> {
    let trimmed = ts.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.date_naive());
    }
    if let Some(prefix) = trimmed.get(..10) {
        if let Ok(date) = NaiveDate::parse_from_str(prefix, "%Y-%m-%d") {
            return Some(date);
        }
    }
    None
}

/// Archived forecast run tuple matching `forecast_runs` columns:
/// `(model_name, run_time, target_date, predicted_temp_max, predicted_temp_min, predicted_precip_sum)`.
pub type UnverifiedForecastRun = (
    String,
    String,
    String,
    Option<f64>,
    Option<f64>,
    Option<f64>,
);

/// Verifies archived forecast runs against subsequent observed/reanalysis days.
///
/// Each element of `unverified_runs` is:
/// `(model_name, run_time, target_date, predicted_temp_max, predicted_temp_min, predicted_precip_sum)`.
pub fn verify_forecasts_against_observations(
    city_id: i64,
    unverified_runs: &[UnverifiedForecastRun],
    observed_days: &[HistoricalWeatherDay],
) -> Vec<ForecastVerificationRecord> {
    let obs_by_date: HashMap<&str, &HistoricalWeatherDay> = observed_days
        .iter()
        .filter_map(|day| {
            let trimmed = day.date.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some((trimmed, day))
            }
        })
        .collect();

    let verified_at = Utc::now().to_rfc3339();
    // Deduplicate by (target_date, model_name, lead_days) matching the SQLite unique index.
    let mut deduped: BTreeMap<(String, String, i32), (String, ForecastVerificationRecord)> =
        BTreeMap::new();

    for (
        model_name,
        run_time,
        target_date,
        predicted_temp_max,
        predicted_temp_min,
        predicted_precip_sum,
    ) in unverified_runs
    {
        let target_key = target_date.trim();
        let Some(obs) = obs_by_date.get(target_key) else {
            continue;
        };

        let pred_max = finite_opt(*predicted_temp_max);
        let pred_min = finite_opt(*predicted_temp_min);
        let pred_precip = finite_opt(*predicted_precip_sum);

        let obs_max = finite_opt(obs.temp_max);
        let obs_min = finite_opt(obs.temp_min);
        let obs_precip = finite_opt(obs.precipitation_sum);

        let temp_max_abs_error = match (pred_max, obs_max) {
            (Some(p), Some(o)) => Some(round2((p - o).abs())),
            _ => None,
        };
        let temp_min_abs_error = match (pred_min, obs_min) {
            (Some(p), Some(o)) => Some(round2((p - o).abs())),
            _ => None,
        };
        let precip_abs_error = match (pred_precip, obs_precip) {
            (Some(p), Some(o)) => Some(round2((p - o).abs())),
            _ => None,
        };

        if temp_max_abs_error.is_none()
            && temp_min_abs_error.is_none()
            && precip_abs_error.is_none()
        {
            continue;
        }

        let lead_days = match (
            parse_date_from_timestamp(run_time),
            parse_date_from_timestamp(target_key),
        ) {
            (Some(run_d), Some(target_d)) => (target_d - run_d).num_days().max(0) as i32,
            _ => 1,
        };

        let normalized_model = if model_name.trim().is_empty() {
            "open_meteo_forecast".to_string()
        } else {
            model_name.trim().to_string()
        };

        let observation_source = if obs.data_source.trim().is_empty() {
            OBSERVATION_SOURCE_REANALYSIS.to_string()
        } else {
            obs.data_source.trim().to_string()
        };

        let record = ForecastVerificationRecord {
            id: 0,
            city_id,
            model_name: normalized_model.clone(),
            target_date: target_key.to_string(),
            lead_days,
            predicted_temp_max: pred_max,
            observed_temp_max: obs_max,
            temp_max_abs_error,
            predicted_temp_min: pred_min,
            observed_temp_min: obs_min,
            temp_min_abs_error,
            predicted_precip_sum: pred_precip,
            observed_precip_sum: obs_precip,
            precip_abs_error,
            observation_source,
            verified_at: verified_at.clone(),
        };

        let key = (target_key.to_string(), normalized_model, lead_days);
        let run_ts = run_time.trim().to_string();
        match deduped.get(&key) {
            Some((existing_run_ts, _)) if existing_run_ts >= &run_ts => {}
            _ => {
                deduped.insert(key, (run_ts, record));
            }
        }
    }

    deduped.into_values().map(|(_, rec)| rec).collect()
}

/// Assembles a grounded, scientifically honest Weather Confidence Report.
pub fn assemble_confidence_report(
    city: &City,
    data_sources: Vec<DataSourceStatusRecord>,
    model_comparison: Vec<ModelComparisonPoint>,
    ensemble_spread: Vec<EnsembleSpreadPoint>,
    ensemble_member_count: usize,
    verifications: Vec<ForecastVerificationRecord>,
) -> ConfidenceReport {
    let multi_model_spreads: Vec<f64> = model_comparison
        .iter()
        .filter(|p| {
            let available = [p.ecmwf_temp, p.gfs_temp, p.icon_temp]
                .into_iter()
                .filter(|v| v.map(f64::is_finite).unwrap_or(false))
                .count();
            available >= 2 && p.spread_temp.is_finite()
        })
        .map(|p| p.spread_temp.max(0.0))
        .collect();

    let avg_inter_model_spread_c = if multi_model_spreads.is_empty() {
        None
    } else {
        let sum: f64 = multi_model_spreads.iter().sum();
        Some(round2(sum / (multi_model_spreads.len() as f64)))
    };

    let model_agreement_label = match avg_inter_model_spread_c {
        None => AGREEMENT_NONE,
        Some(spread) if spread < 1.2 => AGREEMENT_HIGH,
        Some(spread) if spread <= 2.5 => AGREEMENT_MEDIUM,
        Some(_) => AGREEMENT_LOW,
    }
    .to_string();

    let resolved_member_count = if ensemble_member_count > 0 {
        ensemble_member_count
    } else {
        ensemble_spread
            .iter()
            .map(|p| p.member_count)
            .max()
            .unwrap_or(0)
    };

    let max_errors: Vec<f64> = verifications
        .iter()
        .filter_map(|v| finite_opt(v.temp_max_abs_error).map(f64::abs))
        .collect();
    let verification_mae_max_c = if max_errors.is_empty() {
        None
    } else {
        Some(round2(
            max_errors.iter().sum::<f64>() / (max_errors.len() as f64),
        ))
    };

    let min_errors: Vec<f64> = verifications
        .iter()
        .filter_map(|v| finite_opt(v.temp_min_abs_error).map(f64::abs))
        .collect();
    let verification_mae_min_c = if min_errors.is_empty() {
        None
    } else {
        Some(round2(
            min_errors.iter().sum::<f64>() / (min_errors.len() as f64),
        ))
    };

    let mut model_versions: Vec<String> = Vec::new();
    let mut push_unique = |label: String| {
        if !label.trim().is_empty() && !model_versions.contains(&label) {
            model_versions.push(label);
        }
    };

    if model_comparison.iter().any(|p| p.ecmwf_temp.is_some()) {
        push_unique("ECMWF IFS 0.25° (ecmwf_ifs025)".to_string());
    }
    if model_comparison.iter().any(|p| p.gfs_temp.is_some()) {
        push_unique("NOAA GFS Seamless (gfs_seamless)".to_string());
    }
    if model_comparison.iter().any(|p| p.icon_temp.is_some()) {
        push_unique("DWD ICON Seamless (icon_seamless)".to_string());
    }
    if resolved_member_count > 0 {
        push_unique(format!(
            "DWD ICON Ensemble ({} 成员)",
            resolved_member_count
        ));
    }
    for ds in &data_sources {
        let ver = ds.model_version.trim();
        if !ver.is_empty() && !ver.eq_ignore_ascii_case("unknown") {
            push_unique(format!("{}: {}", ds.display_name.trim(), ver));
        }
    }

    let verification_sample_count = verifications.len();

    ConfidenceReport {
        city_id: city.id,
        city_name: city_display_name(city),
        data_sources,
        model_versions,
        model_comparison,
        avg_inter_model_spread_c,
        model_agreement_label,
        ensemble_spread,
        ensemble_member_count: resolved_member_count,
        verifications,
        verification_mae_max_c,
        verification_mae_min_c,
        verification_sample_count,
        scientific_disclaimer: SCIENTIFIC_DISCLAIMER.to_string(),
        generated_at: Utc::now().to_rfc3339(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn sample_city() -> City {
        City {
            id: 7,
            name: "Shanghai".to_string(),
            local_name: Some("上海".to_string()),
            country: "中国".to_string(),
            country_code: "CN".to_string(),
            admin1: "Shanghai".to_string(),
            latitude: 31.2304,
            longitude: 121.4737,
            timezone: "Asia/Shanghai".to_string(),
            is_default: true,
            sort_order: 0,
            is_auto_located: false,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn test_parse_multi_model_json_spread_and_precip() {
        let body = r#"{
            "hourly": {
                "time": ["2026-06-15T00:00", "2026-06-15T01:00", "2026-06-15T02:00"],
                "temperature_2m_ecmwf_ifs025": [22.4, 21.0, 20.5],
                "temperature_2m_gfs_seamless": [23.6, 23.0, null],
                "temperature_2m_icon_seamless": [22.8, null, null],
                "precipitation_probability_ecmwf_ifs025": [10, 40, 20],
                "precipitation_probability_gfs_seamless": [15, 50, null],
                "precipitation_probability_icon_seamless": [20, 35, null]
            }
        }"#;

        let points = parse_multi_model_json(body).expect("multi-model json should parse");
        assert_eq!(points.len(), 3);

        // Hour 0: max 23.6 - min 22.4 = 1.2
        assert_eq!(points[0].time, "2026-06-15T00:00");
        assert_eq!(points[0].ecmwf_temp, Some(22.4));
        assert_eq!(points[0].gfs_temp, Some(23.6));
        assert_eq!(points[0].icon_temp, Some(22.8));
        assert_eq!(points[0].spread_temp, 1.2);
        assert_eq!(points[0].ecmwf_precip_prob, Some(10.0));
        assert_eq!(points[0].gfs_precip_prob, Some(15.0));
        assert_eq!(points[0].icon_precip_prob, Some(20.0));

        // Hour 1: only ECMWF & GFS -> 23.0 - 21.0 = 2.0
        assert_eq!(points[1].spread_temp, 2.0);
        assert_eq!(points[1].icon_temp, None);

        // Hour 2: only 1 model -> spread = 0.0
        assert_eq!(points[2].spread_temp, 0.0);
    }

    #[test]
    fn test_parse_ensemble_json_p10_p50_p90_and_sample_stddev() {
        // 5 members at hour 0: [10.0, 12.0, 14.0, 16.0, 18.0] (intentionally unsorted in JSON keys)
        // Sorted: [10, 12, 14, 16, 18]
        // p10: rank = 0.1 * 4 = 0.4 => 10 + 0.4 * 2 = 10.8
        // p50: rank = 0.5 * 4 = 2.0 => 14.0
        // p90: rank = 0.9 * 4 = 3.6 => 16 + 0.6 * 2 = 17.2
        // mean = 14.0, sum_sq_diff = 16 + 4 + 0 + 4 + 16 = 40, sample variance = 40 / 4 = 10.0
        // sample std_dev = sqrt(10.0) = 3.162277... => 3.16
        let body = r#"{
            "hourly": {
                "time": ["2026-06-15T00:00", "2026-06-15T01:00"],
                "temperature_2m": [13.5, 14.0],
                "temperature_2m_member01": [18.0, 20.0],
                "temperature_2m_member02": [10.0, 20.0],
                "temperature_2m_member03": [14.0, 20.0],
                "temperature_2m_member04": [16.0, null],
                "temperature_2m_member05": [12.0, 20.0]
            }
        }"#;

        let (points, member_count) =
            parse_ensemble_json(body).expect("ensemble json should parse");
        assert_eq!(member_count, 5);
        assert_eq!(points.len(), 2);

        let p0 = &points[0];
        assert_eq!(p0.time, "2026-06-15T00:00");
        assert_eq!(p0.p10_temp, 10.8);
        assert_eq!(p0.median_temp, 14.0);
        assert_eq!(p0.p90_temp, 17.2);
        assert_eq!(p0.std_dev_temp, 3.16);
        assert_eq!(p0.member_count, 5);

        // Hour 1: 4 identical valid members [20.0, 20.0, 20.0, 20.0] => std_dev = 0.0
        let p1 = &points[1];
        assert_eq!(p1.p10_temp, 20.0);
        assert_eq!(p1.median_temp, 20.0);
        assert_eq!(p1.p90_temp, 20.0);
        assert_eq!(p1.std_dev_temp, 0.0);
        assert_eq!(p1.member_count, 4);
    }

    #[test]
    fn test_verify_forecasts_against_observations_and_mae() {
        let runs = vec![
            (
                "open_meteo_forecast".to_string(),
                "2026-06-10T06:00:00Z".to_string(),
                "2026-06-11".to_string(),
                Some(28.5),
                Some(19.0),
                Some(5.0),
            ),
            (
                "open_meteo_forecast".to_string(),
                "2026-06-10T06:00:00Z".to_string(),
                "2026-06-12".to_string(),
                Some(31.0),
                Some(20.0),
                Some(0.0),
            ),
            // Unmatched date should be ignored
            (
                "open_meteo_forecast".to_string(),
                "2026-06-10T06:00:00Z".to_string(),
                "2026-06-15".to_string(),
                Some(29.0),
                Some(21.0),
                Some(1.0),
            ),
        ];

        let observed = vec![
            HistoricalWeatherDay {
                date: "2026-06-11".to_string(),
                temp_max: Some(27.0),
                temp_min: Some(18.5),
                temp_mean: Some(22.7),
                precipitation_sum: Some(7.5),
                rain_sum: Some(7.5),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(15.0),
                weather_code: Some(61),
                sunrise: None,
                sunset: None,
                data_source: OBSERVATION_SOURCE_REANALYSIS.to_string(),
            },
            HistoricalWeatherDay {
                date: "2026-06-12".to_string(),
                temp_max: Some(28.5),
                temp_min: Some(21.5),
                temp_mean: Some(25.0),
                precipitation_sum: Some(0.0),
                rain_sum: Some(0.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(12.0),
                weather_code: Some(0),
                sunrise: None,
                sunset: None,
                data_source: OBSERVATION_SOURCE_REANALYSIS.to_string(),
            },
        ];

        let verifications = verify_forecasts_against_observations(7, &runs, &observed);
        assert_eq!(verifications.len(), 2);

        // Day 1: lead_days = 1, max_err = |28.5 - 27.0| = 1.5, min_err = 0.5, precip_err = 2.5
        assert_eq!(verifications[0].target_date, "2026-06-11");
        assert_eq!(verifications[0].lead_days, 1);
        assert_eq!(verifications[0].temp_max_abs_error, Some(1.5));
        assert_eq!(verifications[0].temp_min_abs_error, Some(0.5));
        assert_eq!(verifications[0].precip_abs_error, Some(2.5));
        assert_eq!(
            verifications[0].observation_source,
            OBSERVATION_SOURCE_REANALYSIS
        );

        // Day 2: lead_days = 2, max_err = |31.0 - 28.5| = 2.5, min_err = |20.0 - 21.5| = 1.5
        assert_eq!(verifications[1].target_date, "2026-06-12");
        assert_eq!(verifications[1].lead_days, 2);
        assert_eq!(verifications[1].temp_max_abs_error, Some(2.5));
        assert_eq!(verifications[1].temp_min_abs_error, Some(1.5));
        assert_eq!(verifications[1].precip_abs_error, Some(0.0));

        // Assemble report and verify MAE: max = (1.5 + 2.5) / 2 = 2.0, min = (0.5 + 1.5) / 2 = 1.0
        let city = sample_city();
        let report = assemble_confidence_report(
            &city,
            vec![],
            vec![
                ModelComparisonPoint {
                    time: "2026-06-15T00:00".to_string(),
                    ecmwf_temp: Some(25.0),
                    gfs_temp: Some(25.8),
                    icon_temp: Some(25.3),
                    spread_temp: 0.8,
                    ecmwf_precip_prob: Some(10.0),
                    gfs_precip_prob: Some(15.0),
                    icon_precip_prob: Some(10.0),
                },
                ModelComparisonPoint {
                    time: "2026-06-15T01:00".to_string(),
                    ecmwf_temp: Some(24.0),
                    gfs_temp: Some(25.0),
                    icon_temp: Some(24.5),
                    spread_temp: 1.0,
                    ecmwf_precip_prob: None,
                    gfs_precip_prob: None,
                    icon_precip_prob: None,
                },
            ],
            vec![],
            0,
            verifications,
        );

        assert_eq!(report.avg_inter_model_spread_c, Some(0.9));
        assert_eq!(report.model_agreement_label, AGREEMENT_HIGH);
        assert_eq!(report.verification_mae_max_c, Some(2.0));
        assert_eq!(report.verification_mae_min_c, Some(1.0));
        assert_eq!(report.verification_sample_count, 2);
        assert_eq!(report.scientific_disclaimer, SCIENTIFIC_DISCLAIMER);
        assert!(report.scientific_disclaimer.contains("不等同于预报准确率"));
        assert!(report.scientific_disclaimer.contains("绝不伪造置信度评分"));
    }

    #[test]
    fn test_agreement_label_thresholds_and_empty_state() {
        let city = sample_city();

        // Empty comparison -> no data label
        let empty_report = assemble_confidence_report(&city, vec![], vec![], vec![], 0, vec![]);
        assert_eq!(empty_report.avg_inter_model_spread_c, None);
        assert_eq!(empty_report.model_agreement_label, AGREEMENT_NONE);
        assert_eq!(empty_report.scientific_disclaimer, SCIENTIFIC_DISCLAIMER);

        // Medium agreement (1.2 <= spread <= 2.5)
        let med_report = assemble_confidence_report(
            &city,
            vec![],
            vec![ModelComparisonPoint {
                time: "2026-06-15T00:00".to_string(),
                ecmwf_temp: Some(20.0),
                gfs_temp: Some(21.8),
                icon_temp: Some(20.5),
                spread_temp: 1.8,
                ecmwf_precip_prob: None,
                gfs_precip_prob: None,
                icon_precip_prob: None,
            }],
            vec![],
            0,
            vec![],
        );
        assert_eq!(med_report.model_agreement_label, AGREEMENT_MEDIUM);

        // Low agreement / divergence (spread > 2.5)
        let div_report = assemble_confidence_report(
            &city,
            vec![],
            vec![ModelComparisonPoint {
                time: "2026-06-15T00:00".to_string(),
                ecmwf_temp: Some(20.0),
                gfs_temp: Some(23.1),
                icon_temp: Some(21.0),
                spread_temp: 3.1,
                ecmwf_precip_prob: None,
                gfs_precip_prob: None,
                icon_precip_prob: None,
            }],
            vec![],
            0,
            vec![],
        );
        assert_eq!(div_report.model_agreement_label, AGREEMENT_LOW);
    }

    #[tokio::test]
    async fn test_confidence_engine_http_mock_requests() {
        let multi_body = r#"{
            "hourly": {
                "time": ["2026-06-15T00:00"],
                "temperature_2m_ecmwf_ifs025": [21.0],
                "temperature_2m_gfs_seamless": [22.5],
                "temperature_2m_icon_seamless": [21.5],
                "precipitation_probability_ecmwf_ifs025": [20],
                "precipitation_probability_gfs_seamless": [30],
                "precipitation_probability_icon_seamless": [25]
            }
        }"#;
        let ensemble_body = r#"{
            "hourly": {
                "time": ["2026-06-15T00:00"],
                "temperature_2m_member01": [20.0],
                "temperature_2m_member02": [22.0],
                "temperature_2m_member03": [24.0]
            }
        }"#;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let multi_resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            multi_body.len(),
            multi_body
        );
        let ensemble_resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            ensemble_body.len(),
            ensemble_body
        );

        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = [0_u8; 2048];
                let n = socket.read(&mut buf).await.unwrap();
                let req_str = String::from_utf8_lossy(&buf[..n]);
                let resp = if req_str.contains("/ensemble") {
                    assert!(req_str.contains("models=icon_seamless"));
                    &ensemble_resp
                } else {
                    assert!(req_str.contains("models=ecmwf_ifs025,gfs_seamless,icon_seamless"));
                    &multi_resp
                };
                socket.write_all(resp.as_bytes()).await.unwrap();
            }
        });

        let engine = ConfidenceEngine::with_base_urls(
            format!("http://{}/forecast", addr),
            format!("http://{}/ensemble", addr),
        );

        let (multi_points, multi_latency) = engine
            .fetch_multi_model_comparison(31.2304, 121.4737)
            .await
            .unwrap();
        assert_eq!(multi_points.len(), 1);
        assert_eq!(multi_points[0].spread_temp, 1.5);
        assert!(multi_latency >= 0);

        let (ens_points, ens_members, ens_latency) = engine
            .fetch_ensemble_spread(31.2304, 121.4737)
            .await
            .unwrap();
        assert_eq!(ens_members, 3);
        assert_eq!(ens_points.len(), 1);
        assert_eq!(ens_points[0].median_temp, 22.0);
        assert_eq!(ens_points[0].std_dev_temp, 2.0);
        assert!(ens_latency >= 0);

        server.await.unwrap();
    }

    #[tokio::test]
    async fn test_confidence_engine_validates_coords_and_handles_api_error() {
        let engine = ConfidenceEngine::new();
        assert!(matches!(
            engine.fetch_multi_model_comparison(95.0, 120.0).await,
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            engine.fetch_ensemble_spread(30.0, 200.0).await,
            Err(AppError::Validation(_))
        ));

        let err_json = r#"{"error": true, "reason": "Invalid parameter"}"#;
        assert!(matches!(
            parse_multi_model_json(err_json),
            Err(AppError::ExternalService(_))
        ));
        assert!(matches!(
            parse_ensemble_json(err_json),
            Err(AppError::ExternalService(_))
        ));
    }
}
