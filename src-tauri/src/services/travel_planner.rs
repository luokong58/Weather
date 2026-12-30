use std::collections::HashMap;

use chrono::{Datelike, Duration, Local, NaiveDate, Utc};

use crate::error::{AppError, AppResult};
use crate::models::{
    HistoricalWeatherDay, TravelDailyPreview, TravelDestination, TravelWeatherSnapshot,
};
use crate::providers::open_meteo::OpenMeteoProvider;

pub const FORECAST_HORIZON_DAYS: i64 = 16;
pub const MAX_DESTINATION_WINDOW_DAYS: i64 = 31;
pub const HISTORICAL_REFERENCE_YEARS: i32 = 3;

pub const DATA_SOURCE_FORECAST_16D: &str = "open_meteo_forecast_16d";
pub const DATA_SOURCE_HISTORICAL_CLIMATE: &str = "historical_climate_statistical_reference";

pub const CLIMATE_ESTIMATE_DISCLAIMER: &str = "行程日期超出 16 天可靠数值预报期限，当前展示基于近 3 年同期 Open-Meteo 历史气象再分析统计均值，仅供参考，临近出发前请刷新实时预报。";

/// Evaluates weather conditions for a travel destination using either:
/// - Real 16-day Open-Meteo Forecast when the travel window falls within `today..=today+15d`, or
/// - Real 3-year same-calendar-window Open-Meteo Historical Climate Statistics otherwise.
pub async fn evaluate_destination_weather(
    open_meteo: &OpenMeteoProvider,
    dest: &TravelDestination,
) -> AppResult<TravelWeatherSnapshot> {
    let today = Local::now().date_naive();
    evaluate_destination_weather_at(open_meteo, dest, today).await
}

/// Same as `evaluate_destination_weather`, with an explicit `today` reference date for deterministic testing.
pub async fn evaluate_destination_weather_at(
    open_meteo: &OpenMeteoProvider,
    dest: &TravelDestination,
    today: NaiveDate,
) -> AppResult<TravelWeatherSnapshot> {
    let (arrival, effective_departure) =
        parse_and_cap_date_window(&dest.arrival_date, &dest.departure_date)?;

    if is_within_forecast_horizon(arrival, effective_departure, today) {
        let forecast = open_meteo
            .fetch_forecast(dest.latitude, dest.longitude)
            .await?;

        let daily: Vec<TravelDailyPreview> = forecast
            .daily
            .iter()
            .filter_map(|point| {
                let d = NaiveDate::parse_from_str(point.date.trim(), "%Y-%m-%d").ok()?;
                if d >= arrival && d <= effective_departure {
                    Some(TravelDailyPreview {
                        date: point.date.clone(),
                        temp_max: finite_round1(Some(point.temperature_2m_max)),
                        temp_min: finite_round1(Some(point.temperature_2m_min)),
                        precip_mm: finite_round1(point.precipitation_sum),
                        wind_max: finite_round1(point.wind_speed_10m_max),
                        weather_code: Some(point.weather_code),
                    })
                } else {
                    None
                }
            })
            .collect();

        if !daily.is_empty() {
            return Ok(score_and_advise_destination(
                dest,
                &daily,
                DATA_SOURCE_FORECAST_16D,
                false,
                None,
            ));
        }
    }

    // Beyond 16 days (or partial overlap beyond 16 days): query past 3 years of real historical reanalysis data.
    let windows = build_historical_reference_windows(arrival, effective_departure, today);
    let mut reference_datasets: Vec<Vec<HistoricalWeatherDay>> = Vec::new();
    let mut last_err: Option<AppError> = None;

    // Fetch up to 3 reference years concurrently while succeeding as long as at least 1 year returns data.
    let mut handles = Vec::with_capacity(windows.len());
    for (ref_start, ref_end) in windows {
        let start_str = ref_start.format("%Y-%m-%d").to_string();
        let end_str = ref_end.format("%Y-%m-%d").to_string();
        handles.push(async move {
            open_meteo
                .fetch_historical(dest.latitude, dest.longitude, &start_str, &end_str)
                .await
        });
    }

    // Run all 3 reference-year requests concurrently
    let mut results = Vec::with_capacity(handles.len());
    let mut iter = handles.into_iter();
    match (iter.next(), iter.next(), iter.next()) {
        (Some(f1), Some(f2), Some(f3)) => {
            let (r1, r2, r3) = tokio::join!(f1, f2, f3);
            results.push(r1);
            results.push(r2);
            results.push(r3);
        }
        (Some(f1), Some(f2), None) => {
            let (r1, r2) = tokio::join!(f1, f2);
            results.push(r1);
            results.push(r2);
        }
        (Some(f1), None, None) => {
            results.push(f1.await);
        }
        _ => {}
    }

    for res in results {
        match res {
            Ok(days) if !days.is_empty() => reference_datasets.push(days),
            Ok(_) => {}
            Err(err) => last_err = Some(err),
        }
    }

    if reference_datasets.is_empty() {
        return Err(last_err.unwrap_or_else(|| {
            AppError::ExternalService(
                "未能获取到近 3 年同期 Open-Meteo 历史气候统计数据".to_string(),
            )
        }));
    }

    let daily = aggregate_historical_climate(arrival, effective_departure, &reference_datasets);

    Ok(score_and_advise_destination(
        dest,
        &daily,
        DATA_SOURCE_HISTORICAL_CLIMATE,
        true,
        Some(CLIMATE_ESTIMATE_DISCLAIMER.to_string()),
    ))
}

/// Parses and validates `arrival_date` / `departure_date` (`YYYY-MM-DD`), enforcing `arrival <= departure`
/// and cleanly capping any single destination window to at most 31 inclusive days.
pub fn parse_and_cap_date_window(
    arrival_date: &str,
    departure_date: &str,
) -> AppResult<(NaiveDate, NaiveDate)> {
    let arrival = NaiveDate::parse_from_str(arrival_date.trim(), "%Y-%m-%d").map_err(|_| {
        AppError::Validation(format!(
            "抵达日期格式无效 ({})，请使用 YYYY-MM-DD 格式",
            arrival_date
        ))
    })?;
    let departure = NaiveDate::parse_from_str(departure_date.trim(), "%Y-%m-%d").map_err(|_| {
        AppError::Validation(format!(
            "离开日期格式无效 ({})，请使用 YYYY-MM-DD 格式",
            departure_date
        ))
    })?;

    if arrival > departure {
        return Err(AppError::Validation(format!(
            "抵达日期 ({}) 不能晚于离开日期 ({})",
            arrival, departure
        )));
    }

    let max_departure = arrival + Duration::days(MAX_DESTINATION_WINDOW_DAYS - 1);
    let capped_departure = departure.min(max_departure);
    Ok((arrival, capped_departure))
}

/// Checks whether the entire destination window falls inside the reliable 16-day forecast horizon (`today..=today+15d`).
pub fn is_within_forecast_horizon(
    arrival: NaiveDate,
    departure: NaiveDate,
    today: NaiveDate,
) -> bool {
    let horizon_end = today + Duration::days(FORECAST_HORIZON_DAYS - 1);
    arrival >= today && departure <= horizon_end
}

/// Safely shifts a calendar date backward by `years` years, mapping Feb 29 to Feb 28 in non-leap years.
pub fn shift_date_years_back(date: NaiveDate, years: i32) -> NaiveDate {
    let target_year = date.year() - years;
    if let Some(exact) = NaiveDate::from_ymd_opt(target_year, date.month(), date.day()) {
        exact
    } else if date.month() == 2 && date.day() == 29 {
        NaiveDate::from_ymd_opt(target_year, 2, 28).expect("February 28 is always a valid date")
    } else {
        NaiveDate::from_ymd_opt(target_year, date.month(), 28).unwrap_or(date)
    }
}

/// Builds up to 3 past-year historical reference windows matching the destination's calendar dates,
/// ensuring all reference dates lie safely in the past (`<= today - 2 days`) and after 1940-01-01.
pub fn build_historical_reference_windows(
    arrival: NaiveDate,
    departure: NaiveDate,
    today: NaiveDate,
) -> Vec<(NaiveDate, NaiveDate)> {
    let archive_cutoff = today - Duration::days(2);
    let min_date = NaiveDate::from_ymd_opt(1940, 1, 1).expect("1940-01-01 is valid");

    let mut base_offset = 1;
    while shift_date_years_back(departure, base_offset) > archive_cutoff && base_offset < 10 {
        base_offset += 1;
    }

    let mut windows = Vec::with_capacity(HISTORICAL_REFERENCE_YEARS as usize);
    for i in 0..HISTORICAL_REFERENCE_YEARS {
        let offset = base_offset + i;
        let ref_start = shift_date_years_back(arrival, offset);
        let ref_end = shift_date_years_back(departure, offset);
        if ref_start >= min_date && ref_end <= today && ref_start <= ref_end {
            windows.push((ref_start, ref_end));
        }
    }
    windows
}

/// Aggregates 1..=3 reference years of `HistoricalWeatherDay` rows into calendar-aligned `TravelDailyPreview` means.
pub fn aggregate_historical_climate(
    arrival: NaiveDate,
    departure: NaiveDate,
    reference_years: &[Vec<HistoricalWeatherDay>],
) -> Vec<TravelDailyPreview> {
    let year_maps: Vec<HashMap<(u32, u32), &HistoricalWeatherDay>> = reference_years
        .iter()
        .map(|days| {
            let mut map = HashMap::with_capacity(days.len());
            for day in days {
                if let Ok(parsed) = NaiveDate::parse_from_str(day.date.trim(), "%Y-%m-%d") {
                    map.insert((parsed.month(), parsed.day()), day);
                }
            }
            map
        })
        .collect();

    let mut previews = Vec::new();
    let mut cursor = arrival;
    while cursor <= departure {
        let key = (cursor.month(), cursor.day());
        let mut max_vals = Vec::new();
        let mut min_vals = Vec::new();
        let mut precip_vals = Vec::new();
        let mut wind_vals = Vec::new();
        let mut code_counts: HashMap<i32, usize> = HashMap::new();

        for map in &year_maps {
            let matched = map.get(&key).copied().or_else(|| {
                if key == (2, 29) {
                    map.get(&(2, 28)).copied()
                } else {
                    None
                }
            });

            if let Some(day) = matched {
                if let Some(v) = day.temp_max.filter(|v| v.is_finite()) {
                    max_vals.push(v);
                }
                if let Some(v) = day.temp_min.filter(|v| v.is_finite()) {
                    min_vals.push(v);
                }
                if let Some(v) = day.precipitation_sum.filter(|v| v.is_finite()) {
                    precip_vals.push(v);
                }
                if let Some(v) = day.wind_speed_max.filter(|v| v.is_finite()) {
                    wind_vals.push(v);
                }
                if let Some(code) = day.weather_code {
                    *code_counts.entry(code).or_insert(0) += 1;
                }
            }
        }

        let dominant_code = code_counts
            .into_iter()
            .max_by(|(code_a, cnt_a), (code_b, cnt_b)| {
                cnt_a.cmp(cnt_b).then_with(|| code_a.cmp(code_b))
            })
            .map(|(code, _)| code);

        previews.push(TravelDailyPreview {
            date: cursor.format("%Y-%m-%d").to_string(),
            temp_max: mean_round1(&max_vals),
            temp_min: mean_round1(&min_vals),
            precip_mm: mean_round1(&precip_vals),
            wind_max: mean_round1(&wind_vals),
            weather_code: dominant_code,
        });

        cursor += Duration::days(1);
    }

    previews
}

/// Computes a grounded weather suitability score (0..=100), packing checklist, activity guidance,
/// and concise Chinese summary strictly from real daily weather previews.
pub fn score_and_advise_destination(
    dest: &TravelDestination,
    daily: &[TravelDailyPreview],
    data_source: &str,
    is_climate_estimate: bool,
    disclaimer: Option<String>,
) -> TravelWeatherSnapshot {
    let evaluated_at = Utc::now().to_rfc3339();

    if daily.is_empty() {
        return TravelWeatherSnapshot {
            destination_id: dest.id,
            data_source: data_source.to_string(),
            is_climate_estimate,
            weather_score: 50,
            avg_temp_max: None,
            avg_temp_min: None,
            total_precip_mm: None,
            rainy_days: 0,
            max_wind_kmh: None,
            summary: format!(
                "{}（{} 至 {}）暂未获取到有效逐日气象数据，请稍后刷新重试。",
                dest.city_name, dest.arrival_date, dest.departure_date
            ),
            packing: vec!["暂缺日期区间天气数据，建议临近出发前刷新以生成精准行李清单".to_string()],
            activities: vec!["请刷新最新天气预报后再确认户外与室内行程安排".to_string()],
            daily: Vec::new(),
            disclaimer,
            evaluated_at,
        };
    }

    let max_temps: Vec<f64> = daily
        .iter()
        .filter_map(|d| d.temp_max)
        .filter(|v| v.is_finite())
        .collect();
    let min_temps: Vec<f64> = daily
        .iter()
        .filter_map(|d| d.temp_min)
        .filter(|v| v.is_finite())
        .collect();
    let precips: Vec<f64> = daily
        .iter()
        .filter_map(|d| d.precip_mm)
        .filter(|v| v.is_finite() && *v >= 0.0)
        .collect();
    let winds: Vec<f64> = daily
        .iter()
        .filter_map(|d| d.wind_max)
        .filter(|v| v.is_finite() && *v >= 0.0)
        .collect();

    let avg_temp_max = mean_round1(&max_temps);
    let avg_temp_min = mean_round1(&min_temps);
    let total_precip_mm = if precips.is_empty() {
        None
    } else {
        Some(round1(precips.iter().sum::<f64>()))
    };
    let max_wind_kmh = winds.iter().copied().reduce(f64::max).map(round1);

    let rainy_days = daily
        .iter()
        .filter(|d| {
            d.precip_mm.is_some_and(|p| p >= 1.0)
                || d.weather_code.is_some_and(is_precip_weather_code)
        })
        .count() as i32;

    let clear_days = daily
        .iter()
        .filter(|d| {
            d.precip_mm.map(|p| p < 1.0).unwrap_or(true)
                && d.weather_code.map(|c| matches!(c, 0..=2)).unwrap_or(true)
        })
        .count();

    let has_thunderstorm = daily
        .iter()
        .any(|d| d.weather_code.is_some_and(|c| matches!(c, 95 | 96 | 99)));
    let has_snow = daily.iter().any(|d| {
        d.weather_code
            .is_some_and(|c| matches!(c, 71 | 73 | 75 | 77 | 85 | 86))
    });
    let has_severe_precip_code = daily.iter().any(|d| {
        d.weather_code
            .is_some_and(|c| matches!(c, 65 | 75 | 82 | 86 | 95 | 96 | 99))
    });

    // 1. Temperature comfort score (peak comfort: 16..=26°C)
    let comfort_temp = match (avg_temp_max, avg_temp_min) {
        (Some(hi), Some(lo)) => (hi + lo) / 2.0,
        (Some(hi), None) => hi,
        (None, Some(lo)) => lo,
        (None, None) => 20.0,
    };

    let mut temp_penalty = if comfort_temp < 16.0 {
        ((16.0 - comfort_temp) * 1.4).min(35.0)
    } else if comfort_temp > 26.0 {
        ((comfort_temp - 26.0) * 2.2).min(35.0)
    } else {
        0.0
    };

    if let Some(hi) = avg_temp_max {
        if hi > 33.0 {
            temp_penalty += ((hi - 33.0) * 1.5).min(10.0);
        }
    }
    if let Some(lo) = avg_temp_min {
        if lo < 0.0 {
            temp_penalty += ((-lo) * 0.8).min(10.0);
        }
    }
    temp_penalty = temp_penalty.min(42.0);

    // 2. Precipitation & rainy days penalty
    let day_count_f = daily.len().max(1) as f64;
    let rainy_ratio = (rainy_days as f64) / day_count_f;
    let avg_daily_precip = total_precip_mm.unwrap_or(0.0) / day_count_f;
    let mut precip_penalty = rainy_ratio * 22.0 + (avg_daily_precip * 1.2).min(16.0);
    if has_severe_precip_code {
        precip_penalty += 5.0;
    }
    precip_penalty = precip_penalty.min(40.0);

    // 3. Wind speed penalty
    let wind_penalty = max_wind_kmh
        .map(|w| {
            if w > 20.0 {
                ((w - 20.0) * 0.5).min(20.0)
            } else {
                0.0
            }
        })
        .unwrap_or(0.0);

    let weather_score = (100.0 - temp_penalty - precip_penalty - wind_penalty)
        .round()
        .clamp(0.0, 100.0) as i32;

    // Grounded packing recommendations strictly derived from observed/statistical metrics
    let mut packing = Vec::new();
    let mut added_sun_protection = false;

    if let Some(lo) = avg_temp_min {
        if lo < 5.0 {
            packing.push(format!(
                "厚羽绒服/保暖大衣、围巾与手套（预计日均最低温 {:.1}°C）",
                lo
            ));
            if lo < 0.0 || has_snow {
                packing.push("防滑保暖鞋与加绒内搭（存在冰冻或降雪风险）".to_string());
            }
        } else if lo < 15.0 {
            packing.push(format!(
                "防风夹克或薄针织分层叠穿衣物（预计日均最低温 {:.1}°C，早晚偏凉）",
                lo
            ));
        }
    }

    if let Some(hi) = avg_temp_max {
        if hi > 28.0 {
            packing.push(format!(
                "轻薄透气短袖与速干夏装（预计日均最高温 {:.1}°C）",
                hi
            ));
            packing.push("高倍防晒霜、太阳镜、遮阳帽与便携补水壶".to_string());
            added_sun_protection = true;
        }
    }

    if packing.is_empty() {
        if let (Some(lo), Some(hi)) = (avg_temp_min, avg_temp_max) {
            packing.push(format!(
                "轻便舒适的春秋长短袖与薄外套（预计日均 {:.1}°C ~ {:.1}°C）",
                lo, hi
            ));
        }
    }

    if let (Some(hi), Some(lo)) = (avg_temp_max, avg_temp_min) {
        let swing = hi - lo;
        if swing >= 10.0 {
            packing.push(format!(
                "易穿脱“洋葱式”叠穿外套（预计昼夜温差约 {:.1}°C）",
                swing
            ));
        }
    }

    if rainy_days > 0 || total_precip_mm.is_some_and(|p| p >= 5.0) {
        packing.push(format!(
            "折叠晴雨伞或轻便雨衣、防水防滑鞋履（预计 {} 天有降水，累计约 {:.1} mm）",
            rainy_days,
            total_precip_mm.unwrap_or(0.0)
        ));
    }

    if let Some(wind) = max_wind_kmh {
        if wind >= 30.0 {
            packing.push(format!(
                "防风冲锋衣或致密防风外层（预计最大风速可达 {:.1} km/h）",
                wind
            ));
        }
    }

    if !added_sun_protection
        && (clear_days > 0 || avg_temp_max.is_some_and(|hi| hi >= 20.0))
    {
        packing.push("太阳镜与日常防晒霜（晴朗时段户外防晒）".to_string());
    }

    // Grounded activity recommendations strictly derived from real metrics
    let mut activities = Vec::new();
    let total_days = daily.len();

    if clear_days > 0
        && avg_temp_min.map(|lo| lo >= 8.0).unwrap_or(true)
        && avg_temp_max.map(|hi| hi <= 31.0).unwrap_or(true)
    {
        activities.push(format!(
            "行程包含 {} 天晴好温和天气，非常适合 City Walk、户外自然景区与地标漫游",
            clear_days
        ));
        activities.push("日出与日落黄金时段光线通透，推荐安排观景台或街景摄影".to_string());
    } else if clear_days > 0 {
        activities.push(format!(
            "有 {} 天天气相对晴朗，可优先将核心户外景点集中安排在晴好日白天",
            clear_days
        ));
    }

    if rainy_days > 0 {
        if (rainy_days as usize) >= total_days {
            activities.push(
                "行程期间多降水，建议优先安排博物馆、美术馆、特色咖啡馆与室内商业体体验"
                    .to_string(),
            );
        } else {
            activities.push(format!(
                "预计有 {} 天存在降水，建议将室内博物馆、展览或咖啡探店作为雨天备选方案",
                rainy_days
            ));
        }
    }

    if let Some(wind) = max_wind_kmh {
        if wind >= 30.0 {
            activities.push(format!(
                "期间风力偏强（最大约 {:.1} km/h），前往海滨、山顶或露天高空项目时注意防风与安全公告",
                wind
            ));
        }
    }

    if let Some(lo) = avg_temp_min {
        if lo < 5.0 {
            activities.push(
                "早晚气温偏低，户外游览建议安排在 11:00–16:00 较暖时段，搭配室内展馆或温泉休憩"
                    .to_string(),
            );
        }
    }

    if let Some(hi) = avg_temp_max {
        if hi > 30.0 {
            activities.push(format!(
                "白天气温较高（均高 {:.1}°C），建议避开正午暴晒，优先安排清晨公园或夜间水岸/夜市活动",
                hi
            ));
        }
    }

    if has_thunderstorm {
        activities.push(
            "预报/气候记录显示存在雷暴信号，请避开空旷水域与高海拔山脊徒步并留意临近预警"
                .to_string(),
        );
    } else if has_snow {
        activities.push(
            "存在降雪信号，可规划雪景打卡，同时预留交通缓冲时间并注意路面防滑".to_string(),
        );
    }

    if activities.is_empty() {
        activities.push("整体气象条件平稳，常规城市观光与室内外行程均可灵活安排".to_string());
    }

    // Concise Chinese summary citing actual date range, avg high/low, rainy days, and total precip
    let first_date = daily
        .first()
        .map(|d| d.date.as_str())
        .unwrap_or(dest.arrival_date.as_str());
    let last_date = daily
        .last()
        .map(|d| d.date.as_str())
        .unwrap_or(dest.departure_date.as_str());
    let mode_tag = if is_climate_estimate {
        "基于近 3 年同期历史气候统计均值（参考）"
    } else {
        "基于 Open-Meteo 16 天实时数值预报"
    };
    let hi_str = avg_temp_max
        .map(|v| format!("{:.1}°C", v))
        .unwrap_or_else(|| "--".to_string());
    let lo_str = avg_temp_min
        .map(|v| format!("{:.1}°C", v))
        .unwrap_or_else(|| "--".to_string());
    let precip_str = total_precip_mm
        .map(|v| format!("{:.1} mm", v))
        .unwrap_or_else(|| "--".to_string());
    let grade = score_grade_label(weather_score);

    let summary = format!(
        "{}（{} 至 {}，共 {} 天）{}：日均最高温 {} / 最低温 {}，降水日 {} 天，累计降水量 {}，天气出行评分 {}/100（{}）。",
        dest.city_name,
        first_date,
        last_date,
        total_days,
        mode_tag,
        hi_str,
        lo_str,
        rainy_days,
        precip_str,
        weather_score,
        grade
    );

    TravelWeatherSnapshot {
        destination_id: dest.id,
        data_source: data_source.to_string(),
        is_climate_estimate,
        weather_score,
        avg_temp_max,
        avg_temp_min,
        total_precip_mm,
        rainy_days,
        max_wind_kmh,
        summary,
        packing,
        activities,
        daily: daily.to_vec(),
        disclaimer,
        evaluated_at,
    }
}

// ============================================================================
// Internal Helpers
// ============================================================================

fn round1(value: f64) -> f64 {
    let rounded = (value * 10.0).round() / 10.0;
    if rounded == 0.0 {
        0.0
    } else {
        rounded
    }
}

fn finite_round1(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite()).map(round1)
}

fn mean_round1(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let sum: f64 = values.iter().sum();
    Some(round1(sum / values.len() as f64))
}

fn is_precip_weather_code(code: i32) -> bool {
    matches!(
        code,
        51 | 53
            | 55
            | 56
            | 57
            | 61
            | 63
            | 65
            | 66
            | 67
            | 71
            | 73
            | 75
            | 77
            | 80
            | 81
            | 82
            | 85
            | 86
            | 95
            | 96
            | 99
    )
}

fn score_grade_label(score: i32) -> &'static str {
    match score {
        85..=100 => "极佳出行天气",
        70..=84 => "适宜出行",
        50..=69 => "一般，建议做好防护",
        _ => "气象条件较差，建议灵活调整行程",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn sample_dest(arrival: &str, departure: &str) -> TravelDestination {
        TravelDestination {
            id: 101,
            plan_id: 1,
            city_name: "京都".to_string(),
            country: "日本".to_string(),
            admin1: "Kyoto".to_string(),
            latitude: 35.0116,
            longitude: 135.7681,
            timezone: "Asia/Tokyo".to_string(),
            arrival_date: arrival.to_string(),
            departure_date: departure.to_string(),
            sort_order: 0,
            notes: String::new(),
            weather: None,
        }
    }

    #[test]
    fn test_horizon_classification_and_31_day_cap() {
        let today = NaiveDate::from_ymd_opt(2026, 5, 1).unwrap();

        // Within 16-day horizon: day 0..=day 15 inclusive
        let (a1, d1) = parse_and_cap_date_window("2026-05-01", "2026-05-16").unwrap();
        assert!(is_within_forecast_horizon(a1, d1, today));

        // Partial overlap beyond 16 days (day 16 = 2026-05-17) -> must NOT be classified as forecast
        let (a2, d2) = parse_and_cap_date_window("2026-05-10", "2026-05-17").unwrap();
        assert!(!is_within_forecast_horizon(a2, d2, today));

        // Entirely beyond 16 days
        let (a3, d3) = parse_and_cap_date_window("2026-08-01", "2026-08-07").unwrap();
        assert!(!is_within_forecast_horizon(a3, d3, today));

        // Invalid range: arrival > departure
        assert!(matches!(
            parse_and_cap_date_window("2026-05-10", "2026-05-05"),
            Err(AppError::Validation(_))
        ));

        // 45-day window gets cleanly capped to 31 inclusive days (May 1 ..= May 31)
        let (a4, d4) = parse_and_cap_date_window("2026-05-01", "2026-06-14").unwrap();
        assert_eq!(a4, NaiveDate::from_ymd_opt(2026, 5, 1).unwrap());
        assert_eq!(d4, NaiveDate::from_ymd_opt(2026, 5, 31).unwrap());
        assert_eq!((d4 - a4).num_days() + 1, 31);
    }

    #[test]
    fn test_leap_year_feb_29_date_shifting_and_aggregation() {
        let feb29 = NaiveDate::from_ymd_opt(2028, 2, 29).unwrap();
        assert_eq!(
            shift_date_years_back(feb29, 1),
            NaiveDate::from_ymd_opt(2027, 2, 28).unwrap()
        );
        assert_eq!(
            shift_date_years_back(feb29, 4),
            NaiveDate::from_ymd_opt(2024, 2, 29).unwrap()
        );

        let arrival = NaiveDate::from_ymd_opt(2028, 2, 28).unwrap();
        let departure = NaiveDate::from_ymd_opt(2028, 3, 1).unwrap();
        let today = NaiveDate::from_ymd_opt(2026, 12, 29).unwrap();
        let windows = build_historical_reference_windows(arrival, departure, today);
        assert_eq!(windows.len(), 3);
        assert_eq!(
            windows[0],
            (
                NaiveDate::from_ymd_opt(2026, 2, 28).unwrap(),
                NaiveDate::from_ymd_opt(2026, 3, 1).unwrap()
            )
        );
        assert_eq!(
            windows[2],
            (
                NaiveDate::from_ymd_opt(2024, 2, 28).unwrap(),
                NaiveDate::from_ymd_opt(2024, 3, 1).unwrap()
            )
        );

        // Non-leap reference year supplies Feb 28 fallback for target Feb 29
        let year_2025 = vec![
            HistoricalWeatherDay {
                date: "2025-02-28".to_string(),
                temp_max: Some(12.0),
                temp_min: Some(4.0),
                temp_mean: Some(8.0),
                precipitation_sum: Some(0.0),
                rain_sum: Some(0.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(14.0),
                weather_code: Some(1),
                sunrise: None,
                sunset: None,
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
            HistoricalWeatherDay {
                date: "2025-03-01".to_string(),
                temp_max: Some(14.0),
                temp_min: Some(5.0),
                temp_mean: Some(9.5),
                precipitation_sum: Some(2.0),
                rain_sum: Some(2.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(16.0),
                weather_code: Some(61),
                sunrise: None,
                sunset: None,
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
        ];
        let year_2024 = vec![
            HistoricalWeatherDay {
                date: "2024-02-28".to_string(),
                temp_max: Some(10.0),
                temp_min: Some(2.0),
                temp_mean: Some(6.0),
                precipitation_sum: Some(1.0),
                rain_sum: Some(1.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(18.0),
                weather_code: Some(2),
                sunrise: None,
                sunset: None,
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
            HistoricalWeatherDay {
                date: "2024-02-29".to_string(),
                temp_max: Some(8.0),
                temp_min: Some(0.0),
                temp_mean: Some(4.0),
                precipitation_sum: Some(4.0),
                rain_sum: Some(4.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(22.0),
                weather_code: Some(61),
                sunrise: None,
                sunset: None,
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
            HistoricalWeatherDay {
                date: "2024-03-01".to_string(),
                temp_max: Some(12.0),
                temp_min: Some(3.0),
                temp_mean: Some(7.5),
                precipitation_sum: Some(0.0),
                rain_sum: Some(0.0),
                snowfall_sum: Some(0.0),
                wind_speed_max: Some(12.0),
                weather_code: Some(0),
                sunrise: None,
                sunset: None,
                data_source: "open_meteo_historical_reanalysis".to_string(),
            },
        ];

        let previews = aggregate_historical_climate(arrival, departure, &[year_2025, year_2024]);
        assert_eq!(previews.len(), 3);
        assert_eq!(previews[1].date, "2028-02-29");
        // Avg of 2025-02-28 (12.0) and 2024-02-29 (8.0) = 10.0
        assert_eq!(previews[1].temp_max, Some(10.0));
        assert_eq!(previews[1].temp_min, Some(2.0));
        assert_eq!(previews[1].precip_mm, Some(2.0));
    }

    #[test]
    fn test_scoring_monotonicity_and_packing_triggers() {
        let dest = sample_dest("2026-05-02", "2026-05-04");

        let sunny_mild = vec![
            TravelDailyPreview {
                date: "2026-05-02".to_string(),
                temp_max: Some(24.0),
                temp_min: Some(16.0),
                precip_mm: Some(0.0),
                wind_max: Some(12.0),
                weather_code: Some(0),
            },
            TravelDailyPreview {
                date: "2026-05-03".to_string(),
                temp_max: Some(25.0),
                temp_min: Some(17.0),
                precip_mm: Some(0.0),
                wind_max: Some(10.0),
                weather_code: Some(1),
            },
            TravelDailyPreview {
                date: "2026-05-04".to_string(),
                temp_max: Some(23.0),
                temp_min: Some(16.0),
                precip_mm: Some(0.0),
                wind_max: Some(14.0),
                weather_code: Some(0),
            },
        ];

        let rainy_cool = vec![
            TravelDailyPreview {
                date: "2026-05-02".to_string(),
                temp_max: Some(14.0),
                temp_min: Some(9.0),
                precip_mm: Some(8.5),
                wind_max: Some(24.0),
                weather_code: Some(61),
            },
            TravelDailyPreview {
                date: "2026-05-03".to_string(),
                temp_max: Some(15.0),
                temp_min: Some(10.0),
                precip_mm: Some(6.0),
                wind_max: Some(26.0),
                weather_code: Some(63),
            },
            TravelDailyPreview {
                date: "2026-05-04".to_string(),
                temp_max: Some(16.0),
                temp_min: Some(10.0),
                precip_mm: Some(0.0),
                wind_max: Some(18.0),
                weather_code: Some(2),
            },
        ];

        let stormy_freezing = vec![
            TravelDailyPreview {
                date: "2026-05-02".to_string(),
                temp_max: Some(1.0),
                temp_min: Some(-7.0),
                precip_mm: Some(22.0),
                wind_max: Some(52.0),
                weather_code: Some(95),
            },
            TravelDailyPreview {
                date: "2026-05-03".to_string(),
                temp_max: Some(0.0),
                temp_min: Some(-9.0),
                precip_mm: Some(18.0),
                wind_max: Some(48.0),
                weather_code: Some(75),
            },
            TravelDailyPreview {
                date: "2026-05-04".to_string(),
                temp_max: Some(2.0),
                temp_min: Some(-6.0),
                precip_mm: Some(15.0),
                wind_max: Some(42.0),
                weather_code: Some(86),
            },
        ];

        let snap_sunny = score_and_advise_destination(
            &dest,
            &sunny_mild,
            DATA_SOURCE_FORECAST_16D,
            false,
            None,
        );
        let snap_rainy = score_and_advise_destination(
            &dest,
            &rainy_cool,
            DATA_SOURCE_FORECAST_16D,
            false,
            None,
        );
        let snap_storm = score_and_advise_destination(
            &dest,
            &stormy_freezing,
            DATA_SOURCE_HISTORICAL_CLIMATE,
            true,
            Some(CLIMATE_ESTIMATE_DISCLAIMER.to_string()),
        );

        assert!(
            snap_sunny.weather_score > snap_rainy.weather_score
                && snap_rainy.weather_score > snap_storm.weather_score,
            "scores must be strictly monotonic: sunny={} > rainy={} > storm={}",
            snap_sunny.weather_score,
            snap_rainy.weather_score,
            snap_storm.weather_score
        );
        assert!(snap_sunny.weather_score >= 90);
        assert!(snap_storm.weather_score <= 35);

        // Packing triggers for freezing + windy + rainy
        let storm_packing = snap_storm.packing.join("\n");
        assert!(storm_packing.contains("羽绒服") || storm_packing.contains("手套"));
        assert!(storm_packing.contains("雨伞") || storm_packing.contains("防水"));
        assert!(storm_packing.contains("防风"));

        // Climate estimate metadata & disclaimer
        assert_eq!(snap_storm.data_source, DATA_SOURCE_HISTORICAL_CLIMATE);
        assert!(snap_storm.is_climate_estimate);
        assert_eq!(
            snap_storm.disclaimer.as_deref(),
            Some(CLIMATE_ESTIMATE_DISCLAIMER)
        );
        assert!(snap_storm.summary.contains("2026-05-02"));
        assert!(snap_storm.summary.contains("2026-05-04"));
        assert!(snap_storm.summary.contains("降水日 3 天"));

        // Hot weather packing trigger (> 28°C)
        let hot_days = vec![TravelDailyPreview {
            date: "2026-07-20".to_string(),
            temp_max: Some(34.0),
            temp_min: Some(25.0),
            precip_mm: Some(0.0),
            wind_max: Some(12.0),
            weather_code: Some(0),
        }];
        let snap_hot = score_and_advise_destination(
            &sample_dest("2026-07-20", "2026-07-20"),
            &hot_days,
            DATA_SOURCE_FORECAST_16D,
            false,
            None,
        );
        let hot_packing = snap_hot.packing.join("\n");
        assert!(hot_packing.contains("短袖"));
        assert!(hot_packing.contains("防晒"));
    }

    #[tokio::test]
    async fn test_evaluate_destination_weather_forecast_vs_historical_climate() {
        let today = Local::now().date_naive();
        let near_arrival = today + Duration::days(2);
        let near_departure = today + Duration::days(3);
        let far_arrival = today + Duration::days(45);
        let far_departure = today + Duration::days(46);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let d1_str = near_arrival.format("%Y-%m-%d").to_string();
        let d2_str = near_departure.format("%Y-%m-%d").to_string();
        let far_windows = build_historical_reference_windows(far_arrival, far_departure, today);
        let w0_d1 = far_windows[0].0.format("%Y-%m-%d").to_string();
        let w0_d2 = far_windows[0].1.format("%Y-%m-%d").to_string();

        // Mock server: 1 forecast request + 3 archive requests (2 fail with HTTP 500, 1 succeeds -> still succeeds!)
        let server = tokio::spawn(async move {
            let mut archive_hits = 0;
            for _ in 0..4 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 4096];
                let n = socket.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();

                let (status, body) = if req.contains("/forecast") {
                    let json = format!(
                        r#"{{
                            "timezone": "Asia/Tokyo",
                            "utc_offset_seconds": 32400,
                            "current": {{
                                "time": "{}T12:00",
                                "temperature_2m": 22.0,
                                "apparent_temperature": 22.0,
                                "relative_humidity_2m": 50.0,
                                "precipitation": 0.0,
                                "rain": 0.0,
                                "showers": 0.0,
                                "snowfall": 0.0,
                                "weather_code": 0,
                                "cloud_cover": 10.0,
                                "pressure_msl": 1015.0,
                                "wind_speed_10m": 10.0,
                                "wind_direction_10m": 120.0,
                                "wind_gusts_10m": 14.0,
                                "is_day": 1
                            }},
                            "hourly": {{ "time": [] }},
                            "daily": {{
                                "time": ["{}", "{}"],
                                "weather_code": [0, 1],
                                "temperature_2m_max": [24.0, 23.0],
                                "temperature_2m_min": [16.0, 15.0],
                                "precipitation_sum": [0.0, 0.2],
                                "wind_speed_10m_max": [12.0, 15.0]
                            }}
                        }}"#,
                        d1_str, d1_str, d2_str
                    );
                    ("200 OK", json)
                } else {
                    archive_hits += 1;
                    if req.contains(&w0_d1) {
                        let json = format!(
                            r#"{{
                                "daily": {{
                                    "time": ["{}", "{}"],
                                    "weather_code": [61, 3],
                                    "temperature_2m_max": [19.0, 21.0],
                                    "temperature_2m_min": [11.0, 12.0],
                                    "temperature_2m_mean": [15.0, 16.5],
                                    "precipitation_sum": [6.4, 0.0],
                                    "wind_speed_10m_max": [22.0, 18.0]
                                }}
                            }}"#,
                            w0_d1, w0_d2
                        );
                        ("200 OK", json)
                    } else {
                        (
                            "500 Internal Server Error",
                            r#"{"error":true,"reason":"simulated partial archive failure"}"#
                                .to_string(),
                        )
                    }
                };

                let response = format!(
                    "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    status,
                    body.len(),
                    body
                );
                socket.write_all(response.as_bytes()).await.unwrap();
            }
            archive_hits
        });

        let provider = OpenMeteoProvider::with_base_urls(
            format!("http://{}/forecast", addr),
            format!("http://{}/search", addr),
            format!("http://{}/aq", addr),
            format!("http://{}/archive", addr),
        );

        // 1. Within 16 days -> real forecast
        let near_dest = sample_dest(
            &near_arrival.format("%Y-%m-%d").to_string(),
            &near_departure.format("%Y-%m-%d").to_string(),
        );
        let near_snap = evaluate_destination_weather_at(&provider, &near_dest, today)
            .await
            .expect("near forecast should succeed");
        assert_eq!(near_snap.data_source, DATA_SOURCE_FORECAST_16D);
        assert!(!near_snap.is_climate_estimate);
        assert!(near_snap.disclaimer.is_none());
        assert_eq!(near_snap.daily.len(), 2);
        assert_eq!(near_snap.rainy_days, 0);
        assert!(near_snap.weather_score >= 90);

        // 2. Beyond 16 days -> historical 3-year reference (succeeds even with only 1/3 years returning data)
        let far_dest = sample_dest(
            &far_arrival.format("%Y-%m-%d").to_string(),
            &far_departure.format("%Y-%m-%d").to_string(),
        );
        let far_snap = evaluate_destination_weather_at(&provider, &far_dest, today)
            .await
            .expect("far historical climate reference should succeed with 1/3 healthy years");
        assert_eq!(far_snap.data_source, DATA_SOURCE_HISTORICAL_CLIMATE);
        assert!(far_snap.is_climate_estimate);
        assert_eq!(
            far_snap.disclaimer.as_deref(),
            Some(CLIMATE_ESTIMATE_DISCLAIMER)
        );
        assert_eq!(far_snap.daily.len(), 2);
        assert_eq!(far_snap.daily[0].date, far_arrival.format("%Y-%m-%d").to_string());
        assert_eq!(far_snap.rainy_days, 1);
        assert_eq!(far_snap.avg_temp_max, Some(20.0));
        assert_eq!(far_snap.total_precip_mm, Some(6.4));

        let archive_hits = server.await.unwrap();
        assert_eq!(archive_hits, 3);
    }
}
