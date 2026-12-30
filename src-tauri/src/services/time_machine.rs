use std::collections::BTreeMap;

use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, Utc};

use crate::error::{AppError, AppResult};
use crate::models::{
    AnnualWeatherReport, City, HistoricalWeatherDay, LocalWeatherRecord, MonthlyClimateStat,
    TimeMachineTimelineResponse, TimelineSnapshot, WrappedPosterData,
};

pub const SOURCE_KIND_REANALYSIS: &str = "historical_reanalysis";
pub const SOURCE_KIND_FORECAST_ARCHIVE: &str = "historical_forecast";
pub const SOURCE_KIND_LOCAL_RECORD: &str = "local_record";

pub const SOURCE_LABEL_REANALYSIS: &str = "Open-Meteo 历史再分析模型 (Archive/ERA5)";
pub const SOURCE_LABEL_FORECAST_ARCHIVE: &str = "历史预报归档记录 (SQLite forecast_runs)";
pub const SOURCE_LABEL_LOCAL_RECORD: &str = "本机运行期间实况采集记录 (SQLite weather_records)";

pub const HISTORICAL_DATA_SOURCE: &str = "open_meteo_historical_reanalysis";
pub const FORECAST_ARCHIVE_DATA_SOURCE: &str = "forecast_runs_archive";
pub const LOCAL_RECORD_DATA_SOURCE: &str = "local_runtime_cache";
pub const WRAPPED_DATA_SOURCE_BADGE: &str = "Open-Meteo 历史再分析数据";

pub const TIMELINE_PROVENANCE_NOTICE: &str = "数据溯源说明：时间机严格分列展示三类独立数据源，绝不混用——(1) 历史再分析数据来自 Open-Meteo 历史再分析模型（Archive/ERA5），覆盖长期历史日期（通常滞后 2~5 天）；(2) 历史预报归档来自本机 SQLite forecast_runs 表中软件运行期间留存的预报快照；(3) 本机实况记录来自本机 SQLite weather_records 表中软件运行期间按日聚合的实况采集缓存。";

pub const ANNUAL_REPORT_DISCLAIMER: &str = "年度天气报告基于 Open-Meteo 历史气象再分析模型数据（Archive/ERA5）统计生成，非当地地面气象站实测年报。当年数据截止至可归档日期（通常滞后约 5 天）。";

const MIN_ARCHIVE_YEAR: i32 = 1940;
const ARCHIVE_LAG_DAYS: i64 = 5;

fn finite_opt(val: Option<f64>) -> Option<f64> {
    val.filter(|v| v.is_finite())
}

fn round1(val: f64) -> f64 {
    let r = (val * 10.0).round() / 10.0;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

fn round2(val: f64) -> f64 {
    let r = (val * 100.0).round() / 100.0;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

fn city_display_name(city: &City) -> String {
    city.local_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(city.name.as_str())
        .to_string()
}

fn extract_date_key(timestamp: &str) -> Option<String> {
    let trimmed = timestamp.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(prefix) = trimmed.get(..10) {
        if let Ok(date) = NaiveDate::parse_from_str(prefix, "%Y-%m-%d") {
            return Some(date.format("%Y-%m-%d").to_string());
        }
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.date_naive().format("%Y-%m-%d").to_string());
    }
    None
}

fn is_sunny_wmo(code: i32) -> bool {
    matches!(code, 0..=1)
}

fn is_cloudy_wmo(code: i32) -> bool {
    matches!(code, 2..=48)
}

fn is_rainy_wmo(code: i32) -> bool {
    matches!(code, 51..=67 | 80..=82 | 95..=99)
}

fn is_snowy_wmo(code: i32) -> bool {
    matches!(code, 71..=77 | 85..=86)
}

fn dominant_weather_code(records: &[&LocalWeatherRecord]) -> Option<i32> {
    let mut counts: BTreeMap<i32, usize> = BTreeMap::new();
    for rec in records {
        if let Some(code) = rec.weather_code {
            *counts.entry(code).or_insert(0) += 1;
        }
    }
    // Highest frequency wins; on tie, prefer the higher WMO code (more notable weather phenomenon).
    counts
        .into_iter()
        .max_by(|(code_a, count_a), (code_b, count_b)| {
            count_a.cmp(count_b).then_with(|| code_a.cmp(code_b))
        })
        .map(|(code, _)| code)
}

/// Builds a Time Machine timeline response while strictly separating and tagging
/// historical reanalysis days, archived forecast runs, and daily-aggregated local runtime records.
pub fn build_timeline_response(
    city_id: i64,
    start_date: &str,
    end_date: &str,
    historical_days: &[HistoricalWeatherDay],
    forecast_runs: Vec<TimelineSnapshot>,
    local_records: &[LocalWeatherRecord],
) -> TimeMachineTimelineResponse {
    // 1. Historical reanalysis snapshots (Open-Meteo Archive / ERA5)
    let mut reanalysis_snapshots: Vec<TimelineSnapshot> = historical_days
        .iter()
        .filter(|day| !day.date.trim().is_empty())
        .enumerate()
        .map(|(idx, day)| {
            let date = day.date.trim().to_string();
            let data_source = if day.data_source.trim().is_empty() {
                HISTORICAL_DATA_SOURCE.to_string()
            } else {
                day.data_source.trim().to_string()
            };
            TimelineSnapshot {
                id: (idx as i64) + 1,
                city_id,
                snapshot_date: date.clone(),
                source_kind: SOURCE_KIND_REANALYSIS.to_string(),
                source_label: SOURCE_LABEL_REANALYSIS.to_string(),
                temp_max: finite_opt(day.temp_max),
                temp_min: finite_opt(day.temp_min),
                temp_mean: finite_opt(day.temp_mean),
                precipitation_sum: finite_opt(day.precipitation_sum),
                wind_speed_max: finite_opt(day.wind_speed_max),
                weather_code: day.weather_code,
                data_source,
                recorded_at: format!("{}T00:00:00Z", date),
            }
        })
        .collect();
    reanalysis_snapshots.sort_by(|a, b| a.snapshot_date.cmp(&b.snapshot_date));

    // 2. Historical forecast archive snapshots (SQLite forecast_runs)
    let mut forecast_archive_snapshots: Vec<TimelineSnapshot> = forecast_runs
        .into_iter()
        .filter(|snap| !snap.snapshot_date.trim().is_empty())
        .enumerate()
        .map(|(idx, mut snap)| {
            if snap.id <= 0 {
                snap.id = (idx as i64) + 1;
            }
            snap.city_id = city_id;
            snap.snapshot_date = snap.snapshot_date.trim().to_string();
            snap.source_kind = SOURCE_KIND_FORECAST_ARCHIVE.to_string();
            snap.source_label = SOURCE_LABEL_FORECAST_ARCHIVE.to_string();
            snap.temp_max = finite_opt(snap.temp_max);
            snap.temp_min = finite_opt(snap.temp_min);
            snap.temp_mean = finite_opt(snap.temp_mean);
            snap.precipitation_sum = finite_opt(snap.precipitation_sum);
            snap.wind_speed_max = finite_opt(snap.wind_speed_max);
            if snap.data_source.trim().is_empty() {
                snap.data_source = FORECAST_ARCHIVE_DATA_SOURCE.to_string();
            }
            snap
        })
        .collect();
    forecast_archive_snapshots.sort_by(|a, b| {
        a.snapshot_date
            .cmp(&b.snapshot_date)
            .then_with(|| a.recorded_at.cmp(&b.recorded_at))
    });

    // 3. Local runtime weather records aggregated per day (SQLite weather_records)
    let mut grouped_local: BTreeMap<String, Vec<&LocalWeatherRecord>> = BTreeMap::new();
    for rec in local_records {
        if let Some(date_key) = extract_date_key(&rec.recorded_at) {
            grouped_local.entry(date_key).or_default().push(rec);
        }
    }

    let local_record_snapshots: Vec<TimelineSnapshot> = grouped_local
        .into_iter()
        .enumerate()
        .map(|(idx, (date_key, recs))| {
            let temps: Vec<f64> = recs
                .iter()
                .map(|r| r.temperature)
                .filter(|t| t.is_finite())
                .collect();

            let (temp_max, temp_min, temp_mean) = if temps.is_empty() {
                (None, None, None)
            } else {
                let max = temps.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                let min = temps.iter().copied().fold(f64::INFINITY, f64::min);
                let mean = temps.iter().sum::<f64>() / (temps.len() as f64);
                (Some(round2(max)), Some(round2(min)), Some(round2(mean)))
            };

            let precip_vals: Vec<f64> = recs
                .iter()
                .filter_map(|r| finite_opt(r.precipitation))
                .map(|p| p.max(0.0))
                .collect();
            let precipitation_sum = if precip_vals.is_empty() {
                None
            } else {
                Some(round2(precip_vals.iter().sum::<f64>()))
            };

            let wind_speed_max = recs
                .iter()
                .filter_map(|r| finite_opt(r.wind_speed))
                .map(|w| w.max(0.0))
                .reduce(f64::max)
                .map(round2);

            let weather_code = dominant_weather_code(&recs);

            let snapshot_id = recs
                .first()
                .map(|r| r.id)
                .filter(|&id| id > 0)
                .unwrap_or((idx as i64) + 1);

            let data_source = recs
                .iter()
                .map(|r| r.data_source.trim())
                .find(|s| !s.is_empty())
                .unwrap_or(LOCAL_RECORD_DATA_SOURCE)
                .to_string();

            let recorded_at = recs
                .iter()
                .map(|r| r.recorded_at.trim())
                .filter(|s| !s.is_empty())
                .max()
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| format!("{}T00:00:00Z", date_key));

            TimelineSnapshot {
                id: snapshot_id,
                city_id,
                snapshot_date: date_key,
                source_kind: SOURCE_KIND_LOCAL_RECORD.to_string(),
                source_label: SOURCE_LABEL_LOCAL_RECORD.to_string(),
                temp_max,
                temp_min,
                temp_mean,
                precipitation_sum,
                wind_speed_max,
                weather_code,
                data_source,
                recorded_at,
            }
        })
        .collect();

    TimeMachineTimelineResponse {
        city_id,
        start_date: start_date.trim().to_string(),
        end_date: end_date.trim().to_string(),
        reanalysis_snapshots,
        forecast_archive_snapshots,
        local_record_snapshots,
        provenance_notice: TIMELINE_PROVENANCE_NOTICE.to_string(),
    }
}

/// Resolves the valid Open-Meteo archive date range `(YYYY-01-01, min(YYYY-12-31, today - 5 days))`
/// for a requested report year, rejecting years earlier than 1940 or in the future.
pub fn resolve_annual_date_bounds(year: i32) -> AppResult<(String, String)> {
    let today = Local::now().date_naive();
    resolve_annual_date_bounds_as_of(year, today)
}

pub(crate) fn resolve_annual_date_bounds_as_of(
    year: i32,
    today: NaiveDate,
) -> AppResult<(String, String)> {
    if year < MIN_ARCHIVE_YEAR {
        return Err(AppError::Validation(format!(
            "年度天气报告仅支持 {} 年及之后的历史再分析数据，不支持 {} 年",
            MIN_ARCHIVE_YEAR, year
        )));
    }
    if year > today.year() {
        return Err(AppError::Validation(format!(
            "不支持查询未来年份（{} 年）的年度天气报告，当前年份为 {} 年",
            year,
            today.year()
        )));
    }

    let start = NaiveDate::from_ymd_opt(year, 1, 1)
        .ok_or_else(|| AppError::Validation(format!("无效年份: {}", year)))?;
    let year_end = NaiveDate::from_ymd_opt(year, 12, 31)
        .ok_or_else(|| AppError::Validation(format!("无效年份: {}", year)))?;
    let archive_cutoff = today - Duration::days(ARCHIVE_LAG_DAYS);
    let end = year_end.min(archive_cutoff);

    if end < start {
        return Err(AppError::Validation(format!(
            "{} 年尚无可用的历史再分析归档数据（Open-Meteo 归档通常滞后约 {} 天，当前截止日期为 {}）",
            year, ARCHIVE_LAG_DAYS, archive_cutoff
        )));
    }

    Ok((
        start.format("%Y-%m-%d").to_string(),
        end.format("%Y-%m-%d").to_string(),
    ))
}

#[derive(Default)]
struct MonthlyAccumulator {
    max_sum: f64,
    max_count: u32,
    min_sum: f64,
    min_count: u32,
    mean_sum: f64,
    mean_count: u32,
    total_precip_mm: f64,
    rainy_days: u32,
}

/// Computes a grounded Annual Weather Report and deterministic Wrapped Poster
/// from Open-Meteo historical reanalysis days for the given city and year.
pub fn compute_annual_report(
    city: &City,
    year: i32,
    days: &[HistoricalWeatherDay],
) -> AppResult<AnnualWeatherReport> {
    if days.is_empty() {
        return Err(AppError::NotFound(format!(
            "未找到 {} 在 {} 年的历史天气再分析数据，无法生成年度报告",
            city_display_name(city),
            year
        )));
    }
    if year < MIN_ARCHIVE_YEAR {
        return Err(AppError::Validation(format!(
            "年度报告年份无效 ({})，仅支持 {} 年及之后",
            year, MIN_ARCHIVE_YEAR
        )));
    }

    let mut days_by_date: BTreeMap<NaiveDate, &HistoricalWeatherDay> = BTreeMap::new();
    for day in days {
        if let Ok(parsed) = NaiveDate::parse_from_str(day.date.trim(), "%Y-%m-%d") {
            if parsed.year() == year {
                days_by_date.insert(parsed, day);
            }
        }
    }

    if days_by_date.is_empty() {
        return Err(AppError::NotFound(format!(
            "未找到 {} 在 {} 年的历史天气再分析数据，无法生成年度报告",
            city_display_name(city),
            year
        )));
    }

    let days_analyzed = days_by_date.len() as i32;
    let mut total_mean_sum = 0.0_f64;
    let mut total_mean_count = 0_u32;
    let mut total_precip_mm = 0.0_f64;

    let mut hottest: Option<(String, f64)> = None;
    let mut coldest: Option<(String, f64)> = None;
    let mut wettest: Option<(String, f64)> = None;
    let mut windiest: Option<(String, f64)> = None;

    let mut sunny_days = 0_u32;
    let mut cloudy_days = 0_u32;
    let mut rainy_days = 0_u32;
    let mut snowy_days = 0_u32;

    let mut monthly_map: BTreeMap<u32, MonthlyAccumulator> = BTreeMap::new();

    for (date, day) in &days_by_date {
        let date_str = date.format("%Y-%m-%d").to_string();
        let t_max = finite_opt(day.temp_max);
        let t_min = finite_opt(day.temp_min);
        let t_mean = finite_opt(day.temp_mean).or(match (t_max, t_min) {
            (Some(hi), Some(lo)) => Some((hi + lo) / 2.0),
            (Some(v), None) | (None, Some(v)) => Some(v),
            (None, None) => None,
        });
        let precip = finite_opt(day.precipitation_sum).map(|v| v.max(0.0));
        let wind = finite_opt(day.wind_speed_max).map(|v| v.max(0.0));

        if let Some(m) = t_mean {
            total_mean_sum += m;
            total_mean_count += 1;
        }

        if let Some(hi) = t_max.or(t_mean) {
            let replace = match &hottest {
                Some((_, best)) => hi > *best,
                None => true,
            };
            if replace {
                hottest = Some((date_str.clone(), round1(hi)));
            }
        }

        if let Some(lo) = t_min.or(t_mean) {
            let replace = match &coldest {
                Some((_, best)) => lo < *best,
                None => true,
            };
            if replace {
                coldest = Some((date_str.clone(), round1(lo)));
            }
        }

        if let Some(p) = precip {
            total_precip_mm += p;
            if p > 0.0 {
                let replace = match &wettest {
                    Some((_, best)) => p > *best,
                    None => true,
                };
                if replace {
                    wettest = Some((date_str.clone(), round1(p)));
                }
            }
        }

        if let Some(w) = wind {
            let replace = match &windiest {
                Some((_, best)) => w > *best,
                None => true,
            };
            if replace {
                windiest = Some((date_str.clone(), round1(w)));
            }
        }

        let mut is_rainy = false;
        if let Some(code) = day.weather_code {
            if is_sunny_wmo(code) {
                sunny_days += 1;
            } else if is_cloudy_wmo(code) {
                cloudy_days += 1;
            } else if is_rainy_wmo(code) {
                rainy_days += 1;
                is_rainy = true;
            } else if is_snowy_wmo(code) {
                snowy_days += 1;
            }
        }

        let acc = monthly_map.entry(date.month()).or_default();
        if let Some(hi) = t_max {
            acc.max_sum += hi;
            acc.max_count += 1;
        }
        if let Some(lo) = t_min {
            acc.min_sum += lo;
            acc.min_count += 1;
        }
        if let Some(mean) = t_mean {
            acc.mean_sum += mean;
            acc.mean_count += 1;
        }
        if let Some(p) = precip {
            acc.total_precip_mm += p;
        }
        if is_rainy {
            acc.rainy_days += 1;
        }
    }

    let avg_temp_mean = if total_mean_count > 0 {
        round1(total_mean_sum / (total_mean_count as f64))
    } else {
        0.0
    };
    let total_precip_mm = round1(total_precip_mm);

    let monthly_stats: Vec<MonthlyClimateStat> = monthly_map
        .into_iter()
        .map(|(month, acc)| {
            let avg_mean = if acc.mean_count > 0 {
                round1(acc.mean_sum / (acc.mean_count as f64))
            } else {
                0.0
            };
            let avg_max = if acc.max_count > 0 {
                round1(acc.max_sum / (acc.max_count as f64))
            } else {
                avg_mean
            };
            let avg_min = if acc.min_count > 0 {
                round1(acc.min_sum / (acc.min_count as f64))
            } else {
                avg_mean
            };
            MonthlyClimateStat {
                month,
                label: format!("{}月", month),
                avg_temp_max: avg_max,
                avg_temp_min: avg_min,
                avg_temp_mean: avg_mean,
                total_precip_mm: round1(acc.total_precip_mm),
                rainy_days: acc.rainy_days,
            }
        })
        .collect();

    let (hottest_day, hottest_temp) = match hottest {
        Some((d, t)) => (Some(d), Some(t)),
        None => (None, None),
    };
    let (coldest_day, coldest_temp) = match coldest {
        Some((d, t)) => (Some(d), Some(t)),
        None => (None, None),
    };
    let (wettest_day, wettest_precip_mm) = match wettest {
        Some((d, p)) => (Some(d), Some(p)),
        None => (None, None),
    };
    let (windiest_day, windiest_speed_kmh) = match windiest {
        Some((d, w)) => (Some(d), Some(w)),
        None => (None, None),
    };

    let city_name = city_display_name(city);
    let wrapped_poster = build_wrapped_poster(
        &city_name,
        year,
        days_analyzed,
        avg_temp_mean,
        hottest_day.as_deref(),
        hottest_temp,
        coldest_day.as_deref(),
        coldest_temp,
        wettest_day.as_deref(),
        wettest_precip_mm,
        windiest_day.as_deref(),
        windiest_speed_kmh,
        total_precip_mm,
        sunny_days,
        cloudy_days,
        rainy_days,
        snowy_days,
        monthly_stats.len(),
    );

    Ok(AnnualWeatherReport {
        city_id: city.id,
        city_name,
        year,
        days_analyzed,
        avg_temp_mean,
        hottest_day,
        hottest_temp,
        coldest_day,
        coldest_temp,
        wettest_day,
        wettest_precip_mm,
        windiest_day,
        windiest_speed_kmh,
        total_precip_mm,
        sunny_days,
        cloudy_days,
        rainy_days,
        snowy_days,
        monthly_stats,
        wrapped_poster,
        data_source: HISTORICAL_DATA_SOURCE.to_string(),
        disclaimer: ANNUAL_REPORT_DISCLAIMER.to_string(),
        generated_at: Utc::now().to_rfc3339(),
    })
}

#[allow(clippy::too_many_arguments)]
fn build_wrapped_poster(
    city_name: &str,
    year: i32,
    days_analyzed: i32,
    avg_temp_mean: f64,
    hottest_day: Option<&str>,
    hottest_temp: Option<f64>,
    coldest_day: Option<&str>,
    coldest_temp: Option<f64>,
    wettest_day: Option<&str>,
    wettest_precip_mm: Option<f64>,
    windiest_day: Option<&str>,
    windiest_speed_kmh: Option<f64>,
    total_precip_mm: f64,
    sunny_days: u32,
    cloudy_days: u32,
    rainy_days: u32,
    snowy_days: u32,
    months_covered: usize,
) -> WrappedPosterData {
    let total_days = days_analyzed.max(1) as f64;
    let sunny_ratio = (sunny_days as f64) / total_days;
    let rainy_ratio = (rainy_days as f64) / total_days;
    let snowy_ratio = (snowy_days as f64) / total_days;
    let temp_span = match (hottest_temp, coldest_temp) {
        (Some(hi), Some(lo)) => round1(hi - lo),
        _ => 0.0,
    };

    let (persona_title, persona_subtitle, accent_gradient) =
        if snowy_days >= 15 || snowy_ratio >= 0.12 {
            (
                "冰雪守望者".to_string(),
                format!(
                    "{} 年共记录 {} 个降雪日，冷峻与洁白勾勒出鲜明的冬日印记",
                    year, snowy_days
                ),
                "linear-gradient(135deg, #38bdf8 0%, #6366f1 55%, #1e293b 100%)".to_string(),
            )
        } else if rainy_ratio >= 0.35 || total_precip_mm >= 1200.0 {
            (
                "细雨漫步者".to_string(),
                format!(
                    "{} 年累计降水 {:.1} mm、共 {} 个降雨日，湿润云气浸润四季",
                    year, total_precip_mm, rainy_days
                ),
                "linear-gradient(135deg, #0ea5e9 0%, #2563eb 55%, #1e3a8a 100%)".to_string(),
            )
        } else if sunny_ratio >= 0.45 || (sunny_days > cloudy_days && sunny_days > rainy_days) {
            (
                "阳光收藏家".to_string(),
                format!(
                    "{} 年收获 {} 个晴朗日，通透阳光成为这座城市的主旋律",
                    year, sunny_days
                ),
                "linear-gradient(135deg, #f59e0b 0%, #f97316 55%, #0284c7 100%)".to_string(),
            )
        } else if temp_span >= 35.0 {
            (
                "四季鲜明之城".to_string(),
                format!(
                    "{} 年极值温差达 {:.1}°C，寒暑交替分明、四季层次立体",
                    year, temp_span
                ),
                "linear-gradient(135deg, #f97316 0%, #8b5cf6 55%, #0ea5e9 100%)".to_string(),
            )
        } else {
            (
                "四季均衡之城".to_string(),
                format!(
                    "{} 年平均气温 {:.1}°C，晴云雨雪节奏温和从容",
                    year, avg_temp_mean
                ),
                "linear-gradient(135deg, #10b981 0%, #0ea5e9 55%, #6366f1 100%)".to_string(),
            )
        };

    let highlight_temp = match (hottest_day, hottest_temp, coldest_day, coldest_temp) {
        (Some(hd), Some(ht), Some(cd), Some(ct)) => format!(
            "极值气温：{} 最热达 {:.1}°C，{} 最冷至 {:.1}°C",
            hd, ht, cd, ct
        ),
        (Some(hd), Some(ht), _, _) => {
            format!("最高气温出现在 {}（{:.1}°C），年均气温 {:.1}°C", hd, ht, avg_temp_mean)
        }
        _ => format!("统计 {} 天平均气温 {:.1}°C", days_analyzed, avg_temp_mean),
    };

    let highlight_precip = match (wettest_day, wettest_precip_mm) {
        (Some(wd), Some(wp)) => format!(
            "全年累计降水 {:.1} mm，单日最大降水出现在 {}（{:.1} mm）",
            total_precip_mm, wd, wp
        ),
        _ => format!(
            "全年累计降水 {:.1} mm，统计期内共记录 {} 个降雨日",
            total_precip_mm, rainy_days
        ),
    };

    let highlight_sky = format!(
        "天气分布（共 {} 天）：晴天 {} 天、多云/阴雾 {} 天、雨天 {} 天、雪天 {} 天",
        days_analyzed, sunny_days, cloudy_days, rainy_days, snowy_days
    );

    let highlight_wind = match (windiest_day, windiest_speed_kmh) {
        (Some(wd), Some(ws)) => format!(
            "年均气温 {:.1}°C，最大日风速出现在 {}（{:.1} km/h）",
            avg_temp_mean, wd, ws
        ),
        _ => format!(
            "年均气温 {:.1}°C，已覆盖 {} 个月份的历史再分析统计",
            avg_temp_mean, months_covered
        ),
    };

    WrappedPosterData {
        city_name: city_name.to_string(),
        year,
        persona_title,
        persona_subtitle,
        accent_gradient,
        highlights: vec![
            highlight_temp,
            highlight_precip,
            highlight_sky,
            highlight_wind,
        ],
        data_source_badge: WRAPPED_DATA_SOURCE_BADGE.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_city() -> City {
        City {
            id: 1,
            name: "Beijing".to_string(),
            local_name: Some("北京".to_string()),
            country: "中国".to_string(),
            country_code: "CN".to_string(),
            admin1: "Beijing".to_string(),
            latitude: 39.9042,
            longitude: 116.4074,
            timezone: "Asia/Shanghai".to_string(),
            is_default: true,
            sort_order: 0,
            is_auto_located: false,
            created_at: "2025-01-01T00:00:00Z".to_string(),
            updated_at: "2025-01-01T00:00:00Z".to_string(),
        }
    }

    fn make_history_day(
        date: &str,
        max: f64,
        min: f64,
        mean: f64,
        precip: f64,
        wind: f64,
        code: i32,
    ) -> HistoricalWeatherDay {
        HistoricalWeatherDay {
            date: date.to_string(),
            temp_max: Some(max),
            temp_min: Some(min),
            temp_mean: Some(mean),
            precipitation_sum: Some(precip),
            rain_sum: Some(precip),
            snowfall_sum: Some(0.0),
            wind_speed_max: Some(wind),
            weather_code: Some(code),
            sunrise: None,
            sunset: None,
            data_source: HISTORICAL_DATA_SOURCE.to_string(),
        }
    }

    #[test]
    fn test_build_timeline_response_strictly_separates_three_sources() {
        let historical_days = vec![
            make_history_day("2025-07-02", 34.0, 23.0, 28.5, 0.0, 14.0, 0),
            make_history_day("2025-07-01", 31.0, 21.0, 26.0, 12.4, 22.0, 61),
        ];

        let forecast_runs = vec![TimelineSnapshot {
            id: 101,
            city_id: 1,
            snapshot_date: "2025-07-01".to_string(),
            source_kind: "wrong_kind_should_be_overridden".to_string(),
            source_label: "old_label".to_string(),
            temp_max: Some(30.5),
            temp_min: Some(20.5),
            temp_mean: Some(25.5),
            precipitation_sum: Some(10.0),
            wind_speed_max: Some(20.0),
            weather_code: Some(61),
            data_source: "open_meteo_forecast".to_string(),
            recorded_at: "2025-06-30T08:00:00Z".to_string(),
        }];

        let local_records = vec![
            LocalWeatherRecord {
                id: 501,
                city_id: 1,
                recorded_at: "2025-07-01T08:00:00Z".to_string(),
                temperature: 22.0,
                apparent_temperature: Some(22.5),
                humidity: Some(70.0),
                precipitation: Some(1.5),
                wind_speed: Some(12.0),
                pressure: Some(1008.0),
                weather_code: Some(61),
                data_source: "local_runtime_cache".to_string(),
            },
            LocalWeatherRecord {
                id: 502,
                city_id: 1,
                recorded_at: "2025-07-01T14:00:00Z".to_string(),
                temperature: 30.0,
                apparent_temperature: Some(32.0),
                humidity: Some(55.0),
                precipitation: Some(0.5),
                wind_speed: Some(18.5),
                pressure: Some(1005.0),
                weather_code: Some(61),
                data_source: "local_runtime_cache".to_string(),
            },
            LocalWeatherRecord {
                id: 503,
                city_id: 1,
                recorded_at: "2025-07-02T12:00:00Z".to_string(),
                temperature: 33.2,
                apparent_temperature: Some(35.0),
                humidity: Some(40.0),
                precipitation: Some(0.0),
                wind_speed: Some(9.0),
                pressure: Some(1010.0),
                weather_code: Some(0),
                data_source: "local_runtime_cache".to_string(),
            },
        ];

        let resp = build_timeline_response(
            1,
            "2025-07-01",
            "2025-07-02",
            &historical_days,
            forecast_runs,
            &local_records,
        );

        assert_eq!(resp.city_id, 1);
        assert_eq!(resp.reanalysis_snapshots.len(), 2);
        assert_eq!(resp.forecast_archive_snapshots.len(), 1);
        assert_eq!(resp.local_record_snapshots.len(), 2);

        // Chronological order and strict tagging for reanalysis
        assert_eq!(resp.reanalysis_snapshots[0].snapshot_date, "2025-07-01");
        assert_eq!(resp.reanalysis_snapshots[1].snapshot_date, "2025-07-02");
        for snap in &resp.reanalysis_snapshots {
            assert_eq!(snap.source_kind, SOURCE_KIND_REANALYSIS);
            assert_eq!(snap.source_label, SOURCE_LABEL_REANALYSIS);
        }

        // Strict tagging for forecast archive
        let f_snap = &resp.forecast_archive_snapshots[0];
        assert_eq!(f_snap.source_kind, SOURCE_KIND_FORECAST_ARCHIVE);
        assert_eq!(f_snap.source_label, SOURCE_LABEL_FORECAST_ARCHIVE);
        assert_eq!(f_snap.id, 101);

        // Daily aggregation and strict tagging for local records
        let l_day1 = &resp.local_record_snapshots[0];
        assert_eq!(l_day1.snapshot_date, "2025-07-01");
        assert_eq!(l_day1.source_kind, SOURCE_KIND_LOCAL_RECORD);
        assert_eq!(l_day1.source_label, SOURCE_LABEL_LOCAL_RECORD);
        assert_eq!(l_day1.temp_max, Some(30.0));
        assert_eq!(l_day1.temp_min, Some(22.0));
        assert_eq!(l_day1.temp_mean, Some(26.0));
        assert_eq!(l_day1.precipitation_sum, Some(2.0));
        assert_eq!(l_day1.wind_speed_max, Some(18.5));
        assert_eq!(l_day1.weather_code, Some(61));
        assert_eq!(l_day1.recorded_at, "2025-07-01T14:00:00Z");

        assert!(resp.provenance_notice.contains("Open-Meteo"));
        assert!(resp.provenance_notice.contains("forecast_runs"));
        assert!(resp.provenance_notice.contains("weather_records"));
    }

    #[test]
    fn test_compute_annual_report_statistics_and_wrapped_poster() {
        let city = sample_city();
        let days = vec![
            make_history_day("2025-01-15", 2.0, -8.5, -3.2, 0.0, 28.4, 71),  // snowy, coldest
            make_history_day("2025-01-16", 4.0, -5.0, -0.5, 0.0, 15.0, 0),   // sunny
            make_history_day("2025-04-10", 20.0, 10.0, 15.0, 0.0, 42.6, 1),  // sunny, windiest
            make_history_day("2025-07-20", 38.4, 26.0, 32.2, 0.0, 16.0, 0),  // sunny, hottest
            make_history_day("2025-07-21", 30.0, 22.0, 26.0, 64.5, 25.0, 95), // rainy, wettest
            make_history_day("2025-10-05", 19.0, 9.0, 14.0, 0.0, 11.0, 3),   // cloudy
        ];

        let report = compute_annual_report(&city, 2025, &days).expect("annual report should build");

        assert_eq!(report.city_id, 1);
        assert_eq!(report.city_name, "北京");
        assert_eq!(report.year, 2025);
        assert_eq!(report.days_analyzed, 6);
        // Mean of [-3.2, -0.5, 15.0, 32.2, 26.0, 14.0] = 83.5 / 6 = 13.9166 -> 13.9
        assert_eq!(report.avg_temp_mean, 13.9);
        assert_eq!(report.hottest_day.as_deref(), Some("2025-07-20"));
        assert_eq!(report.hottest_temp, Some(38.4));
        assert_eq!(report.coldest_day.as_deref(), Some("2025-01-15"));
        assert_eq!(report.coldest_temp, Some(-8.5));
        assert_eq!(report.wettest_day.as_deref(), Some("2025-07-21"));
        assert_eq!(report.wettest_precip_mm, Some(64.5));
        assert_eq!(report.windiest_day.as_deref(), Some("2025-04-10"));
        assert_eq!(report.windiest_speed_kmh, Some(42.6));
        assert_eq!(report.total_precip_mm, 64.5);

        assert_eq!(report.sunny_days, 3);
        assert_eq!(report.cloudy_days, 1);
        assert_eq!(report.rainy_days, 1);
        assert_eq!(report.snowy_days, 1);

        // Monthly stats should only contain months 1, 4, 7, 10 in ascending order
        assert_eq!(report.monthly_stats.len(), 4);
        assert_eq!(report.monthly_stats[0].month, 1);
        assert_eq!(report.monthly_stats[0].label, "1月");
        assert_eq!(report.monthly_stats[2].month, 7);
        assert_eq!(report.monthly_stats[2].label, "7月");
        assert_eq!(report.monthly_stats[2].total_precip_mm, 64.5);
        assert_eq!(report.monthly_stats[2].rainy_days, 1);

        // Wrapped poster checks (1/6 = 16.7% snow -> 冰雪守望者)
        assert_eq!(report.wrapped_poster.persona_title, "冰雪守望者");
        assert_eq!(report.wrapped_poster.highlights.len(), 4);
        assert!(report.wrapped_poster.highlights[0].contains("2025-07-20"));
        assert!(report.wrapped_poster.highlights[0].contains("38.4"));
        assert!(report.wrapped_poster.highlights[1].contains("2025-07-21"));
        assert!(report.wrapped_poster.highlights[1].contains("64.5"));
        assert_eq!(
            report.wrapped_poster.data_source_badge,
            "Open-Meteo 历史再分析数据"
        );
        assert_eq!(report.disclaimer, ANNUAL_REPORT_DISCLAIMER);
    }

    #[test]
    fn test_compute_annual_report_rejects_empty_and_mismatched_year() {
        let city = sample_city();
        let err = compute_annual_report(&city, 2025, &[]).unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));

        let wrong_year_days = vec![make_history_day("2024-06-01", 28.0, 18.0, 23.0, 0.0, 10.0, 0)];
        let err_mismatch = compute_annual_report(&city, 2025, &wrong_year_days).unwrap_err();
        assert!(matches!(err_mismatch, AppError::NotFound(_)));
    }

    #[test]
    fn test_resolve_annual_date_bounds_validation() {
        let today = NaiveDate::from_ymd_opt(2026, 6, 20).unwrap();

        // Past full year
        let (s, e) = resolve_annual_date_bounds_as_of(2024, today).unwrap();
        assert_eq!(s, "2024-01-01");
        assert_eq!(e, "2024-12-31");

        // Current year clamped to today - 5 days
        let (s_cur, e_cur) = resolve_annual_date_bounds_as_of(2026, today).unwrap();
        assert_eq!(s_cur, "2026-01-01");
        assert_eq!(e_cur, "2026-06-15");

        // Lower bound year 1940 allowed, 1939 rejected
        assert!(resolve_annual_date_bounds_as_of(1940, today).is_ok());
        assert!(matches!(
            resolve_annual_date_bounds_as_of(1939, today),
            Err(AppError::Validation(_))
        ));

        // Future year rejected
        assert!(matches!(
            resolve_annual_date_bounds_as_of(2027, today),
            Err(AppError::Validation(_))
        ));

        // Early January current year before 5-day archive lag completes
        let jan3 = NaiveDate::from_ymd_opt(2026, 1, 3).unwrap();
        assert!(matches!(
            resolve_annual_date_bounds_as_of(2026, jan3),
            Err(AppError::Validation(_))
        ));
    }

    #[test]
    fn test_wrapped_poster_personas_sunny_rainy_and_balanced() {
        let city = sample_city();

        // Predominantly sunny -> 阳光收藏家
        let sunny_days = vec![
            make_history_day("2025-05-01", 25.0, 14.0, 19.5, 0.0, 10.0, 0),
            make_history_day("2025-05-02", 26.0, 15.0, 20.5, 0.0, 12.0, 1),
            make_history_day("2025-05-03", 24.0, 13.0, 18.5, 0.0, 9.0, 2),
        ];
        let sunny_report = compute_annual_report(&city, 2025, &sunny_days).unwrap();
        assert_eq!(sunny_report.wrapped_poster.persona_title, "阳光收藏家");
        assert_eq!(sunny_report.wrapped_poster.highlights.len(), 4);

        // Predominantly rainy -> 细雨漫步者
        let rainy_days = vec![
            make_history_day("2025-06-01", 24.0, 19.0, 21.5, 22.0, 14.0, 61),
            make_history_day("2025-06-02", 23.0, 18.5, 20.8, 35.4, 16.0, 63),
            make_history_day("2025-06-03", 25.0, 19.0, 22.0, 0.0, 10.0, 3),
        ];
        let rainy_report = compute_annual_report(&city, 2025, &rainy_days).unwrap();
        assert_eq!(rainy_report.wrapped_poster.persona_title, "细雨漫步者");

        // Balanced mild cloudy/mixed -> 四季均衡之城
        let balanced_days = vec![
            make_history_day("2025-09-01", 23.0, 15.0, 19.0, 0.0, 10.0, 2),
            make_history_day("2025-09-02", 22.0, 14.0, 18.0, 0.0, 11.0, 3),
            make_history_day("2025-09-03", 24.0, 16.0, 20.0, 0.0, 10.0, 45),
            make_history_day("2025-09-04", 25.0, 16.0, 20.5, 0.0, 9.0, 0),
        ];
        let balanced_report = compute_annual_report(&city, 2025, &balanced_days).unwrap();
        assert_eq!(balanced_report.wrapped_poster.persona_title, "四季均衡之城");
    }
}
