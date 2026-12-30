use std::cmp::Ordering;
use std::collections::HashMap;

use chrono::{Duration, NaiveDateTime, Utc};
use serde_json::Value;
use tracing::warn;

use crate::models::{
    City, HourlyForecastPoint, LifestyleRecommendation, UserSettings, WeatherBundle,
    WeatherEvidence,
};
use crate::providers::ai::AiProvider;
use crate::services::rule_engine::{wmo_weather_description, WeatherContextSnapshot};
use crate::services::secrets;

pub const LIFESTYLE_DATA_SOURCE: &str = "lifestyle_rule_engine";
pub const AI_MODE_API: &str = "ai_api";
pub const AI_MODE_LOCAL: &str = "local_rule_engine";

pub const ALL_LIFESTYLE_CATEGORIES: [&str; 6] = [
    "clothing",
    "exercise",
    "commute",
    "laundry",
    "photography",
    "outdoor",
];

/// Deterministically computes all 6 grounded lifestyle recommendations from a real `WeatherBundle`.
///
/// Categories returned (in canonical order):
/// 1. `clothing` (穿衣指数)
/// 2. `exercise` (运动指数)
/// 3. `commute` (出行指数)
/// 4. `laundry` (洗晒指数)
/// 5. `photography` (摄影指数)
/// 6. `outdoor` (户外活动指数)
pub fn compute_lifestyle_recommendations(
    city: &City,
    bundle: &WeatherBundle,
    temp_unit: &str,
    wind_unit: &str,
) -> Vec<LifestyleRecommendation> {
    let computed_at = Utc::now().to_rfc3339();
    vec![
        compute_clothing(city, bundle, temp_unit, wind_unit, &computed_at),
        compute_exercise(city, bundle, temp_unit, wind_unit, &computed_at),
        compute_commute(city, bundle, temp_unit, wind_unit, &computed_at),
        compute_laundry(city, bundle, temp_unit, wind_unit, &computed_at),
        compute_photography(city, bundle, temp_unit, wind_unit, &computed_at),
        compute_outdoor(city, bundle, temp_unit, wind_unit, &computed_at),
    ]
}

/// Enriches computed lifestyle recommendations with grounded Chinese explanations.
///
/// When a valid AI API key exists in Windows Credential Manager and the OpenAI-compatible API
/// responds with valid grounded interpretations citing the provided scores and evidence, sets
/// `ai_explanation` on each recommendation and returns `"ai_api"`.
///
/// If no API key is configured or the upstream call fails/returns unparseable content, populates
/// deterministic grounded narratives built directly from the computed evidence and returns
/// `"local_rule_engine"`.
pub async fn enrich_with_ai_if_requested(
    ai: &AiProvider,
    settings: &UserSettings,
    city: &City,
    bundle: &WeatherBundle,
    recs: &mut [LifestyleRecommendation],
) -> String {
    let api_key = match secrets::get_ai_api_key() {
        Ok(key) => key,
        Err(err) => {
            warn!(
                target: "weather::lifestyle",
                error = %err,
                "Failed to read AI API key from keyring; using local lifestyle narratives"
            );
            None
        }
    };

    enrich_with_optional_key(ai, settings, api_key.as_deref(), city, bundle, recs).await
}

async fn enrich_with_optional_key(
    ai: &AiProvider,
    settings: &UserSettings,
    api_key: Option<&str>,
    city: &City,
    bundle: &WeatherBundle,
    recs: &mut [LifestyleRecommendation],
) -> String {
    if recs.is_empty() {
        return AI_MODE_LOCAL.to_string();
    }

    let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) else {
        apply_local_narratives(city, recs);
        return AI_MODE_LOCAL.to_string();
    };

    let ctx = WeatherContextSnapshot {
        primary_city: city.clone(),
        weather: Some(bundle.clone()),
        active_alerts: Vec::new(),
        comparison_cities: Vec::new(),
        historical_days: Vec::new(),
        local_records: Vec::new(),
        temperature_unit: settings.temperature_unit.clone(),
        wind_speed_unit: settings.wind_speed_unit.clone(),
    };

    let prompt = build_ai_enrichment_prompt(city, recs);
    match ai
        .chat_with_context(
            &settings.ai_base_url,
            &settings.ai_model,
            settings.ai_temperature,
            key,
            &prompt,
            &[],
            &ctx,
        )
        .await
    {
        Ok(raw_reply) => {
            let parsed = parse_ai_explanations(&raw_reply);
            if !parsed.is_empty() {
                for rec in recs.iter_mut() {
                    if let Some(explanation) = parsed.get(&rec.category) {
                        rec.ai_explanation = Some(explanation.clone());
                    } else {
                        rec.ai_explanation = Some(build_local_narrative(city, rec));
                    }
                }
                return AI_MODE_API.to_string();
            }

            warn!(
                target: "weather::lifestyle",
                "AI lifestyle explanation response could not be parsed into categories; falling back to local narrative"
            );
            apply_local_narratives(city, recs);
            AI_MODE_LOCAL.to_string()
        }
        Err(err) => {
            warn!(
                target: "weather::lifestyle",
                error = %err,
                "AI lifestyle enrichment failed; falling back to local narrative"
            );
            apply_local_narratives(city, recs);
            AI_MODE_LOCAL.to_string()
        }
    }
}

fn apply_local_narratives(city: &City, recs: &mut [LifestyleRecommendation]) {
    for rec in recs.iter_mut() {
        rec.ai_explanation = Some(build_local_narrative(city, rec));
    }
}

fn build_local_narrative(city: &City, rec: &LifestyleRecommendation) -> String {
    let city_name = city_display_name(city);
    let label = category_display_name(&rec.category);
    let evidence_snippet: Vec<String> = rec
        .evidence
        .iter()
        .take(3)
        .map(|ev| format!("{}为{}（{}）", ev.metric, ev.value, ev.impact))
        .collect();
    let tip_clause = rec
        .tips
        .first()
        .map(|t| format!("核心建议：{}", t))
        .unwrap_or_default();

    if evidence_snippet.is_empty() {
        format!(
            "【本地规则解读】{}当前{}评分 {}/100（{}）。{}{}",
            city_name, label, rec.score, rec.level, rec.summary, tip_clause
        )
    } else {
        format!(
            "【本地规则解读】{}当前{}评分 {}/100（{}），主要依据：{}。{}",
            city_name,
            label,
            rec.score,
            rec.level,
            evidence_snippet.join("；"),
            tip_clause
        )
    }
}

fn build_ai_enrichment_prompt(city: &City, recs: &[LifestyleRecommendation]) -> String {
    let city_name = city_display_name(city);
    let mut lines = Vec::new();
    lines.push(format!(
        "请为「{}」以下生活指数生成简明、自然的中文解读（每项 45~85 字）。",
        city_name
    ));
    lines.push(
        "严格要求：必须仅引用下方给出的评分、等级与实测依据，绝对禁止编造任何未给出的数值、时间或天气现象。"
            .to_string(),
    );
    lines.push(
        "请仅返回一个合法的 JSON 对象，键名严格使用下方 category 英文标识（clothing、exercise、commute、laundry、photography、outdoor），值为对应中文解读字符串，不要输出额外说明文字："
            .to_string(),
    );
    lines.push(String::new());

    for rec in recs {
        let ev_text: Vec<String> = rec
            .evidence
            .iter()
            .map(|e| format!("{}: {} ({})", e.metric, e.value, e.impact))
            .collect();
        lines.push(format!(
            "- {} ({}): 评分 {}/100 [{}], 摘要: {}, 依据: [{}]",
            rec.category,
            category_display_name(&rec.category),
            rec.score,
            rec.level,
            rec.summary,
            ev_text.join("; ")
        ));
    }

    lines.join("\n")
}

fn parse_ai_explanations(raw: &str) -> HashMap<String, String> {
    let mut result = HashMap::new();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return result;
    }

    let cleaned = strip_code_fences(trimmed);
    let json_candidate = extract_json_object_slice(cleaned).unwrap_or(cleaned);

    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(json_candidate) {
        for (key, value) in map {
            if let Some(canonical) = normalize_category_key(&key) {
                if let Some(text) = value.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                    result.insert(canonical.to_string(), text.to_string());
                }
            }
        }
        if !result.is_empty() {
            return result;
        }
    }

    // Secondary fallback: line-oriented "category: explanation" or "穿衣指数：explanation"
    for line in cleaned.lines() {
        let line = line.trim().trim_start_matches(['-', '*', '•', ' ']);
        if let Some((lhs, rhs)) = line.split_once('：').or_else(|| line.split_once(':')) {
            let key_clean = lhs.trim().trim_matches(['*', '`', '"', '\'']);
            let val_clean = rhs.trim().trim_matches(['"', '\'']);
            if let Some(canonical) = normalize_category_key(key_clean) {
                if !val_clean.is_empty() {
                    result.insert(canonical.to_string(), val_clean.to_string());
                }
            }
        }
    }

    result
}

fn strip_code_fences(input: &str) -> &str {
    let trimmed = input.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest
            .split_once('\n')
            .map(|(_, body)| body)
            .unwrap_or(rest);
        return after_lang
            .trim()
            .strip_suffix("```")
            .unwrap_or(after_lang)
            .trim();
    }
    trimmed
}

fn extract_json_object_slice(input: &str) -> Option<&str> {
    let start = input.find('{')?;
    let end = input.rfind('}')?;
    if end > start {
        input.get(start..=end)
    } else {
        None
    }
}

fn normalize_category_key(raw: &str) -> Option<&'static str> {
    let lower = raw.trim().to_ascii_lowercase();
    match lower.as_str() {
        "clothing" | "穿衣" | "穿衣指数" => Some("clothing"),
        "exercise" | "运动" | "运动指数" => Some("exercise"),
        "commute" | "出行" | "出行指数" | "通勤" => Some("commute"),
        "laundry" | "洗晒" | "洗晒指数" | "晾晒" => Some("laundry"),
        "photography" | "摄影" | "摄影指数" => Some("photography"),
        "outdoor" | "户外" | "户外活动" | "户外活动指数" => Some("outdoor"),
        _ => None,
    }
}

// ============================================================================
// 1. Clothing (穿衣指数)
// ============================================================================

fn compute_clothing(
    city: &City,
    bundle: &WeatherBundle,
    temp_unit: &str,
    wind_unit: &str,
    computed_at: &str,
) -> LifestyleRecommendation {
    let cur = &bundle.current;
    let feels = cur.apparent_temperature;
    let actual_temp = cur.temperature_2m;
    let next_12h = extract_upcoming_hours(bundle, 12);
    let max_prob_12h = max_rain_probability(&next_12h);

    let daily_range = bundle
        .daily
        .first()
        .map(|d| (d.temperature_2m_min, d.temperature_2m_max, false))
        .or_else(|| {
            let next_24h = extract_upcoming_hours(bundle, 24);
            let min_t = next_24h
                .iter()
                .map(|p| p.temperature_2m)
                .min_by(f64::total_cmp)?;
            let max_t = next_24h
                .iter()
                .map(|p| p.temperature_2m)
                .max_by(f64::total_cmp)?;
            Some((min_t, max_t, true))
        });

    let mut score = 100.0_f64;

    // Apparent temperature comfort penalty (ideal 18..=24 °C)
    if feels < 18.0 {
        score -= ((18.0 - feels) * 2.1).min(48.0);
    } else if feels > 24.0 {
        score -= ((feels - 24.0) * 3.0).min(48.0);
    }

    // Diurnal temperature spread penalty
    let spread = daily_range.map(|(lo, hi, _)| (hi - lo).abs()).unwrap_or(0.0);
    if spread >= 12.0 {
        score -= 16.0;
    } else if spread >= 8.0 {
        score -= 9.0;
    } else if spread >= 5.0 {
        score -= 3.0;
    }

    // Wind chill & gust penalty
    let wind_chill_delta = actual_temp - feels;
    if cur.wind_gusts_10m >= 45.0 || cur.wind_speed_10m >= 30.0 {
        score -= 15.0;
    } else if cur.wind_gusts_10m >= 32.0 || cur.wind_speed_10m >= 20.0 {
        score -= 8.0;
    } else if actual_temp <= 10.0 && wind_chill_delta >= 2.5 {
        score -= 6.0;
    }

    // Precipitation penalty
    let wet_now = cur.precipitation > 0.0
        || cur.snowfall > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code);
    if wet_now {
        score -= 18.0;
    } else if max_prob_12h.is_some_and(|p| p >= 50.0) {
        score -= 10.0;
    } else if max_prob_12h.is_some_and(|p| p >= 30.0) {
        score -= 4.0;
    }

    let final_score = clamp_score(score);
    let level = score_to_level(final_score);

    let (tier_label, core_outfit) = if feels <= -5.0 {
        (
            "极寒保暖",
            "加厚羽绒服、保暖内衣与厚毛衣叠穿，佩戴围巾、手套和保暖帽。",
        )
    } else if feels <= 5.0 {
        (
            "寒冷防护",
            "羽绒服或厚棉服搭配毛衣内搭与防风长裤，注意颈部与足部保暖。",
        )
    } else if feels <= 12.0 {
        (
            "偏凉多层",
            "防风大衣、夹克或冲锋衣内搭针织衫/卫衣，室内外便于穿脱。",
        )
    } else if feels <= 18.0 {
        (
            "凉爽轻外套",
            "风衣、牛仔外套或薄针织开衫配长袖衬衫/T恤及长裤。",
        )
    } else if feels <= 24.0 {
        (
            "温和舒适",
            "长袖衬衫、薄卫衣或短袖外搭轻薄开衫即可舒适出行。",
        )
    } else if feels <= 29.0 {
        (
            "偏暖透气",
            "棉麻或纯棉短袖搭配透气长裤/裙装，浅色系更利于散热。",
        )
    } else {
        (
            "炎热轻薄",
            "轻薄速干短袖与透气短裤/长裙，注意物理防晒与及时补水。",
        )
    };

    let mut evidence = Vec::with_capacity(5);
    evidence.push(WeatherEvidence {
        metric: "体感温度".to_string(),
        value: format!(
            "{}（实测 {}）",
            format_temp(feels, temp_unit),
            format_temp(actual_temp, temp_unit)
        ),
        impact: if (18.0..=24.0).contains(&feels) {
            "处于舒适温区，常规单层或薄外套即可".to_string()
        } else if feels < 10.0 {
            "体感偏冷，需加强保暖与防风叠穿".to_string()
        } else if feels > 28.0 {
            "体感炎热，需选择轻薄透气面料".to_string()
        } else if feels < 18.0 {
            "微凉体感，建议搭配外套".to_string()
        } else {
            "体感偏暖，宜轻装透气".to_string()
        },
    });

    if let Some((lo, hi, is_hourly_fallback)) = daily_range {
        let metric_name = if is_hourly_fallback {
            "未来24h温差"
        } else {
            "今日高低温差"
        };
        evidence.push(WeatherEvidence {
            metric: metric_name.to_string(),
            value: format!(
                "{} ~ {}（温差 {}）",
                format_temp(lo, temp_unit),
                format_temp(hi, temp_unit),
                format_temp_diff(spread, temp_unit)
            ),
            impact: if spread >= 10.0 {
                "昼夜温差显著，早晚与午间需洋葱式分层增减衣物".to_string()
            } else if spread >= 6.0 {
                "早晚有一定温差，建议随身备薄外套".to_string()
            } else {
                "全天气温波动平稳，穿衣厚度易于掌握".to_string()
            },
        });
    } else {
        evidence.push(WeatherEvidence {
            metric: "相对湿度".to_string(),
            value: format!("{:.0}%", cur.relative_humidity_2m),
            impact: if cur.relative_humidity_2m >= 75.0 {
                "湿度偏高，易加重闷热或湿冷体感".to_string()
            } else {
                "湿度适中，体感较为干爽".to_string()
            },
        });
    }

    evidence.push(WeatherEvidence {
        metric: "风速与风寒".to_string(),
        value: format!(
            "{}（阵风 {}）",
            format_wind(cur.wind_speed_10m, wind_unit),
            format_wind(cur.wind_gusts_10m, wind_unit)
        ),
        impact: if cur.wind_gusts_10m >= 40.0 || cur.wind_speed_10m >= 25.0 {
            "风力较强，风寒效应明显，外层宜选致密防风材质".to_string()
        } else if actual_temp <= 10.0 && wind_chill_delta >= 2.0 {
            format!(
                "冷风拉低体感约 {}，建议做好领口防风",
                format_temp_diff(wind_chill_delta, temp_unit)
            )
        } else {
            "风力温和，对体感温度影响较小".to_string()
        },
    });

    let precip_val = match max_prob_12h {
        Some(prob) => format!(
            "{}，当前 {:.1} mm / 未来12h最高概率 {:.0}%",
            wmo_weather_description(cur.weather_code),
            cur.precipitation,
            prob
        ),
        None => format!(
            "{}，当前降水 {:.1} mm",
            wmo_weather_description(cur.weather_code),
            cur.precipitation
        ),
    };
    evidence.push(WeatherEvidence {
        metric: "降水与防水需求".to_string(),
        value: precip_val,
        impact: if wet_now {
            "正在降水，建议外穿防水外套并穿防滑耐湿鞋履".to_string()
        } else if max_prob_12h.is_some_and(|p| p >= 50.0) {
            "未来12小时降雨概率高，出门需备雨具和耐湿鞋履".to_string()
        } else {
            "短期降水风险较低，常规衣物鞋履即可".to_string()
        },
    });

    let mut tips = vec![core_outfit.to_string()];
    if spread >= 10.0 {
        tips.push(format!(
            "昼夜温差达 {}，早晚出门请额外携带易穿脱保暖外层。",
            format_temp_diff(spread, temp_unit)
        ));
    }
    if wet_now || max_prob_12h.is_some_and(|p| p >= 40.0) {
        tips.push("存在降水风险，优先选择防泼水面料外套与防滑鞋底，并随身携带雨伞。".to_string());
    }
    if let Some(uv) = resolve_current_uv(bundle) {
        if uv >= 6.0 {
            tips.push(format!(
                "紫外线指数达 {:.1}（{}），户外建议搭配防晒衣、遮阳帽与太阳镜。",
                uv,
                uv_level_label(uv)
            ));
        }
    }
    if cur.wind_speed_10m >= 25.0 || cur.wind_gusts_10m >= 40.0 {
        tips.push(format!(
            "阵风可达 {}，避免穿着过于宽松易灌风的衣物。",
            format_wind(cur.wind_gusts_10m, wind_unit)
        ));
    }

    let summary = format!(
        "当前{}，实测 {}、体感 {}，{}穿搭方案：{}",
        wmo_weather_description(cur.weather_code),
        format_temp(actual_temp, temp_unit),
        format_temp(feels, temp_unit),
        tier_label,
        core_outfit
    );

    LifestyleRecommendation {
        id: 0,
        city_id: city.id,
        category: "clothing".to_string(),
        score: final_score,
        level: level.to_string(),
        title: format!("穿衣指数 · {}", tier_label),
        summary,
        tips,
        ai_explanation: None,
        evidence,
        data_source: LIFESTYLE_DATA_SOURCE.to_string(),
        computed_at: computed_at.to_string(),
    }
}

// ============================================================================
// 2. Exercise (运动指数)
// ============================================================================

fn compute_exercise(
    city: &City,
    bundle: &WeatherBundle,
    temp_unit: &str,
    wind_unit: &str,
    computed_at: &str,
) -> LifestyleRecommendation {
    let cur = &bundle.current;
    let feels = cur.apparent_temperature;
    let uv = resolve_current_uv(bundle);
    let next_6h = extract_upcoming_hours(bundle, 6);
    let max_prob_6h = max_rain_probability(&next_6h);

    let mut score = 100.0_f64;

    // Air quality penalty (US AQI, EU AQI, PM2.5)
    let aq = bundle.air_quality.as_ref();
    let us_aqi = aq.and_then(|a| a.us_aqi);
    let eu_aqi = aq.and_then(|a| a.european_aqi);
    let pm25 = aq.and_then(|a| a.pm2_5);

    if us_aqi.is_some_and(|v| v > 200.0) || pm25.is_some_and(|v| v > 115.0) {
        score -= 65.0;
    } else if us_aqi.is_some_and(|v| v > 150.0) || pm25.is_some_and(|v| v > 75.0) {
        score -= 48.0;
    } else if us_aqi.is_some_and(|v| v > 100.0)
        || eu_aqi.is_some_and(|v| v > 60.0)
        || pm25.is_some_and(|v| v > 35.0)
    {
        score -= 24.0;
    } else if us_aqi.is_some_and(|v| v > 50.0)
        || eu_aqi.is_some_and(|v| v > 40.0)
        || pm25.is_some_and(|v| v > 15.0)
    {
        score -= 8.0;
    }

    // Temperature comfort penalty (ideal exercise 12..=22 °C)
    if feels < 0.0 {
        score -= (35.0 + (-feels).min(15.0) * 1.5).min(55.0);
    } else if feels < 12.0 {
        score -= (12.0 - feels) * 2.0;
    } else if feels > 30.0 {
        score -= (24.0 + (feels - 30.0) * 3.5).min(55.0);
    } else if feels > 22.0 {
        score -= (feels - 22.0) * 2.8;
    }

    // Rain / snow / storm penalty
    let severe_precip = cur.precipitation >= 4.0
        || is_thunderstorm_code(cur.weather_code)
        || matches!(cur.weather_code, 65 | 66 | 67 | 75 | 82 | 86);
    let active_precip = cur.precipitation > 0.0
        || cur.snowfall > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code);
    if severe_precip {
        score -= 55.0;
    } else if active_precip {
        score -= 35.0;
    } else if max_prob_6h.is_some_and(|p| p >= 60.0) {
        score -= 16.0;
    } else if max_prob_6h.is_some_and(|p| p >= 35.0) {
        score -= 7.0;
    }

    // UV penalty
    if let Some(u) = uv {
        if u >= 8.0 {
            score -= 18.0;
        } else if u >= 6.0 {
            score -= 10.0;
        } else if u >= 3.0 {
            score -= 3.0;
        }
    }

    // Wind penalty
    if cur.wind_speed_10m >= 35.0 || cur.wind_gusts_10m >= 50.0 {
        score -= 22.0;
    } else if cur.wind_speed_10m >= 22.0 || cur.wind_gusts_10m >= 36.0 {
        score -= 10.0;
    }

    let final_score = clamp_score(score);
    let level = score_to_level(final_score);

    let (aq_value, aq_impact) = format_air_quality_evidence(us_aqi, eu_aqi, pm25);

    let mut evidence = Vec::with_capacity(5);
    evidence.push(WeatherEvidence {
        metric: "空气质量 (AQI / PM2.5)".to_string(),
        value: aq_value,
        impact: aq_impact,
    });
    evidence.push(WeatherEvidence {
        metric: "运动体感温度".to_string(),
        value: format_temp(feels, temp_unit),
        impact: if (12.0..=22.0).contains(&feels) {
            "处于有氧运动黄金温区，心肺负荷适中".to_string()
        } else if feels < 0.0 {
            "体感严寒，肌肉与呼吸道刺激大，建议室内训练".to_string()
        } else if feels < 12.0 {
            "气温偏凉，运动前需充分动态热身".to_string()
        } else if feels > 30.0 {
            "热应激与中暑风险高，避免户外剧烈运动".to_string()
        } else {
            "体感偏暖，运动中需加大补水与电解质摄入".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "紫外线指数".to_string(),
        value: uv
            .map(|u| format!("{:.1}（{}）", u, uv_level_label(u)))
            .unwrap_or_else(|| "暂无实测数据".to_string()),
        impact: match uv {
            Some(u) if u >= 8.0 => "紫外线很强，应避开正午暴晒时段".to_string(),
            Some(u) if u >= 6.0 => "紫外线偏强，户外运动请做好防晒".to_string(),
            Some(_) => "紫外线强度可控，对户外锻炼干扰小".to_string(),
            None => "当前未提供紫外线读数，白天仍建议关注光照强度".to_string(),
        },
    });
    evidence.push(WeatherEvidence {
        metric: "风速与阵风".to_string(),
        value: format!(
            "{}（阵风 {}）",
            format_wind(cur.wind_speed_10m, wind_unit),
            format_wind(cur.wind_gusts_10m, wind_unit)
        ),
        impact: if cur.wind_speed_10m >= 30.0 || cur.wind_gusts_10m >= 45.0 {
            "风力较大，逆风阻力明显且骑行易受侧风干扰".to_string()
        } else if cur.wind_speed_10m >= 20.0 {
            "有一定风力，球类与骑行需注意风向变化".to_string()
        } else {
            "风力平缓，利于跑步与各类户外运动".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "降水与天气状态".to_string(),
        value: match max_prob_6h {
            Some(p) => format!(
                "{}，当前 {:.1} mm / 未来6h概率 {:.0}%",
                wmo_weather_description(cur.weather_code),
                cur.precipitation,
                p
            ),
            None => format!(
                "{}，当前降水 {:.1} mm",
                wmo_weather_description(cur.weather_code),
                cur.precipitation
            ),
        },
        impact: if active_precip {
            "存在实时雨雪，户外路面湿滑，建议转为室内锻炼".to_string()
        } else if max_prob_6h.is_some_and(|p| p >= 50.0) {
            "短期降雨概率较高，户外运动请就近选择有遮蔽路线".to_string()
        } else {
            "无明显降水干扰，场地干爽安全".to_string()
        },
    });

    let mut tips = Vec::new();
    if final_score < 45 {
        tips.push("当前气象条件不利于户外高强度训练，建议优先改为室内力量、瑜伽或跑步机锻炼。".to_string());
    } else if final_score >= 80 {
        tips.push("气象条件优越，适合慢跑、骑行、徒步及户外球类等中大强度运动。".to_string());
    } else {
        tips.push("适合中低强度户外有氧活动（如快走、慢跑或拉伸），请结合自身体感控制心率。".to_string());
    }
    if us_aqi.is_some_and(|v| v > 100.0) || pm25.is_some_and(|v| v > 35.0) {
        tips.push("空气污染物浓度偏高，敏感人群应缩短户外停留并降低深呼吸频次。".to_string());
    }
    if uv.is_some_and(|u| u >= 6.0) {
        tips.push("紫外线较强，建议选择清晨或傍晚时段锻炼，并涂抹耐汗防晒霜。".to_string());
    }
    if feels >= 26.0 {
        tips.push("每 15~20 分钟适量补充含电解质水分，预防脱水与热疲劳。".to_string());
    } else if feels <= 10.0 {
        tips.push("运动前至少进行 8~10 分钟动态热身，结束后及时擦汗防风着凉。".to_string());
    }

    let summary = format!(
        "运动指数 {}/100（{}）：体感 {}，{}，风速 {}。",
        final_score,
        level,
        format_temp(feels, temp_unit),
        wmo_weather_description(cur.weather_code),
        format_wind(cur.wind_speed_10m, wind_unit)
    );

    LifestyleRecommendation {
        id: 0,
        city_id: city.id,
        category: "exercise".to_string(),
        score: final_score,
        level: level.to_string(),
        title: format!("运动指数 · {}", level),
        summary,
        tips,
        ai_explanation: None,
        evidence,
        data_source: LIFESTYLE_DATA_SOURCE.to_string(),
        computed_at: computed_at.to_string(),
    }
}

// ============================================================================
// 3. Commute (出行指数)
// ============================================================================

fn compute_commute(
    city: &City,
    bundle: &WeatherBundle,
    _temp_unit: &str,
    wind_unit: &str,
    computed_at: &str,
) -> LifestyleRecommendation {
    let cur = &bundle.current;
    let next_12h = extract_upcoming_hours(bundle, 12);
    let peak_rain = peak_rain_hour(&next_12h);
    let max_prob_12h = peak_rain
        .map(|(_, p)| p)
        .or_else(|| bundle.daily.first().and_then(|d| d.precipitation_probability_max));
    let total_precip_12h = sum_precipitation(&next_12h);
    let visibility = cur
        .visibility
        .or_else(|| next_12h.first().and_then(|p| p.visibility));

    let mut score = 100.0_f64;

    // Active rain/snow/thunderstorm
    let severe_precip = cur.precipitation >= 4.0
        || is_thunderstorm_code(cur.weather_code)
        || matches!(cur.weather_code, 65 | 66 | 67 | 82);
    let snow_now = cur.snowfall > 0.0 || is_snow_code(cur.weather_code);
    let rain_now = cur.precipitation > 0.0 || is_rain_or_storm_code(cur.weather_code);

    if severe_precip {
        score -= 45.0;
    } else if snow_now {
        score -= 38.0;
    } else if rain_now {
        score -= 24.0;
    }

    // Next-12h max precipitation probability (scaled to avoid double-crushing already active rain)
    if let Some(prob) = max_prob_12h {
        let weight = if severe_precip || snow_now || rain_now {
            0.45
        } else {
            1.0
        };
        if prob >= 75.0 {
            score -= 26.0 * weight;
        } else if prob >= 50.0 {
            score -= 17.0 * weight;
        } else if prob >= 30.0 {
            score -= 8.0 * weight;
        }
    }

    // Visibility penalty
    if let Some(vis) = visibility {
        if vis < 500.0 {
            score -= 45.0;
        } else if vis < 1000.0 {
            score -= 32.0;
        } else if vis < 3000.0 {
            score -= 18.0;
        } else if vis < 6000.0 {
            score -= 8.0;
        }
    }

    // Wind gusts & sustained wind penalty
    if cur.wind_gusts_10m >= 60.0 || cur.wind_speed_10m >= 40.0 {
        score -= 30.0;
    } else if cur.wind_gusts_10m >= 45.0 || cur.wind_speed_10m >= 30.0 {
        score -= 18.0;
    } else if cur.wind_gusts_10m >= 32.0 || cur.wind_speed_10m >= 20.0 {
        score -= 8.0;
    }

    let final_score = clamp_score(score);
    let level = score_to_level(final_score);

    let prob_value = match (peak_rain, max_prob_12h, total_precip_12h) {
        (Some((pt, p)), _, Some(mm)) => {
            format!("{:.0}%（峰值 {}，累计约 {:.1} mm）", p, short_hour_label(&pt.time), mm)
        }
        (Some((pt, p)), _, None) => {
            format!("{:.0}%（峰值 {}）", p, short_hour_label(&pt.time))
        }
        (None, Some(p), _) => format!("{:.0}%（日预报峰值）", p),
        _ => "暂无逐小时降水概率数据".to_string(),
    };

    let mut evidence = Vec::with_capacity(4);
    evidence.push(WeatherEvidence {
        metric: "未来12h最高降水概率".to_string(),
        value: prob_value,
        impact: match max_prob_12h {
            Some(p) if p >= 70.0 => "高概率降雨，通勤易遇积水拥堵，务必携带雨具".to_string(),
            Some(p) if p >= 50.0 => "较可能出现降水，建议随身备伞并预留通勤余量".to_string(),
            Some(p) if p >= 30.0 => "存在零星阵雨可能，两轮骑行需留意天气变化".to_string(),
            Some(_) => "未来12小时降水风险低，路面总体干爽".to_string(),
            None => "以当前实况降水状态为主要出行参考".to_string(),
        },
    });
    evidence.push(WeatherEvidence {
        metric: "实时雨雪状况".to_string(),
        value: format!(
            "{}，降水 {:.1} mm / 降雪 {:.1} cm",
            wmo_weather_description(cur.weather_code),
            cur.precipitation,
            cur.snowfall
        ),
        impact: if severe_precip {
            "强降水或雷暴天气，道路湿滑且制动距离显著拉长".to_string()
        } else if snow_now {
            "降雪易导致路面结冰打滑，优先选轨道交通".to_string()
        } else if rain_now {
            "路面湿滑，驾车与骑行请降低车速".to_string()
        } else {
            "当前无实时雨雪影响".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "水平能见度".to_string(),
        value: visibility
            .map(format_visibility)
            .unwrap_or_else(|| "暂无能见度实测".to_string()),
        impact: match visibility {
            Some(v) if v < 1000.0 => "低能见度严重影响行车视线，务必开启雾灯并拉大车距".to_string(),
            Some(v) if v < 5000.0 => "能见度一般，高速与高架路段请谨慎控速".to_string(),
            Some(_) => "能见度良好，道路视野清晰".to_string(),
            None => "当前数据源未提供能见度读数".to_string(),
        },
    });
    evidence.push(WeatherEvidence {
        metric: "持续风速与阵风".to_string(),
        value: format!(
            "{}（阵风 {}）",
            format_wind(cur.wind_speed_10m, wind_unit),
            format_wind(cur.wind_gusts_10m, wind_unit)
        ),
        impact: if cur.wind_gusts_10m >= 45.0 || cur.wind_speed_10m >= 30.0 {
            "强阵风影响骑行稳定与高车身行车安全，留意高空坠物".to_string()
        } else if cur.wind_gusts_10m >= 32.0 {
            "阵风稍显明显，打伞与两轮骑行注意侧风".to_string()
        } else {
            "风力平稳，交通通行不受侧风干扰".to_string()
        },
    });

    let mut tips = Vec::new();
    if severe_precip || snow_now || visibility.is_some_and(|v| v < 1000.0) {
        tips.push("建议优先搭乘地铁/轨道交通，减少长途自驾及露天两轮骑行。".to_string());
    } else if rain_now || max_prob_12h.is_some_and(|p| p >= 50.0) {
        tips.push("外出请携带折叠伞或雨衣，并提前预留 10~15 分钟通勤缓冲时间。".to_string());
    } else {
        tips.push("步行、骑行、公交与自驾均较顺畅，按常规路线出行即可。".to_string());
    }
    if visibility.is_some_and(|v| v < 3000.0) {
        tips.push("能见度偏低，驾车请及时开启近光灯与雾灯，保持安全跟车距离。".to_string());
    }
    if cur.wind_gusts_10m >= 40.0 {
        tips.push(format!(
            "阵风达 {}，途经高楼风口与桥梁路段注意侧风和广告牌隐患。",
            format_wind(cur.wind_gusts_10m, wind_unit)
        ));
    }

    let summary = format!(
        "出行指数 {}/100（{}）：当前{}，阵风 {}，{}。",
        final_score,
        level,
        wmo_weather_description(cur.weather_code),
        format_wind(cur.wind_gusts_10m, wind_unit),
        match max_prob_12h {
            Some(p) => format!("未来12小时最高降水概率 {:.0}%", p),
            None => format!("实时降水 {:.1} mm", cur.precipitation),
        }
    );

    LifestyleRecommendation {
        id: 0,
        city_id: city.id,
        category: "commute".to_string(),
        score: final_score,
        level: level.to_string(),
        title: format!("出行指数 · {}", level),
        summary,
        tips,
        ai_explanation: None,
        evidence,
        data_source: LIFESTYLE_DATA_SOURCE.to_string(),
        computed_at: computed_at.to_string(),
    }
}

// ============================================================================
// 4. Laundry (洗晒指数)
// ============================================================================

fn compute_laundry(
    city: &City,
    bundle: &WeatherBundle,
    temp_unit: &str,
    wind_unit: &str,
    computed_at: &str,
) -> LifestyleRecommendation {
    let cur = &bundle.current;
    let next_12h = extract_upcoming_hours(bundle, 12);
    let max_prob_12h = max_rain_probability(&next_12h)
        .or_else(|| bundle.daily.first().and_then(|d| d.precipitation_probability_max));
    let total_precip_12h = sum_precipitation(&next_12h);
    let avg_humidity_12h = average_optional(next_12h.iter().filter_map(|p| p.relative_humidity_2m));
    let effective_humidity = avg_humidity_12h
        .map(|avg| (cur.relative_humidity_2m + avg) * 0.5)
        .unwrap_or(cur.relative_humidity_2m);
    let uv = resolve_current_uv(bundle);

    let mut score = 100.0_f64;

    // Active precipitation & upcoming precipitation probability
    let wet_now = cur.precipitation > 0.0
        || cur.snowfall > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code);
    if wet_now {
        score -= 65.0;
    } else if max_prob_12h.is_some_and(|p| p >= 70.0)
        || total_precip_12h.is_some_and(|mm| mm >= 3.0)
    {
        score -= 50.0;
    } else if max_prob_12h.is_some_and(|p| p >= 50.0)
        || total_precip_12h.is_some_and(|mm| mm >= 1.0)
    {
        score -= 35.0;
    } else if max_prob_12h.is_some_and(|p| p >= 30.0) {
        score -= 18.0;
    } else if max_prob_12h.is_some_and(|p| p >= 15.0) {
        score -= 6.0;
    }

    // Humidity penalty
    if effective_humidity >= 88.0 {
        score -= 38.0;
    } else if effective_humidity >= 78.0 {
        score -= 24.0;
    } else if effective_humidity >= 65.0 {
        score -= 13.0;
    } else if effective_humidity >= 55.0 {
        score -= 4.0;
    }

    // Cloud cover penalty
    if cur.cloud_cover >= 85.0 {
        score -= 16.0;
    } else if cur.cloud_cover >= 60.0 {
        score -= 9.0;
    } else if cur.cloud_cover >= 35.0 {
        score -= 3.0;
    }

    // UV drying boost & cold slowdown
    if let Some(u) = uv {
        if u >= 4.0 && cur.cloud_cover < 50.0 && !wet_now {
            score += 5.0;
        }
    }
    if cur.temperature_2m < 5.0 {
        score -= 10.0;
    }

    // Wind ventilation
    if cur.wind_gusts_10m >= 42.0 || cur.wind_speed_10m >= 30.0 {
        score -= 15.0;
    } else if cur.wind_speed_10m < 4.0 {
        score -= 5.0;
    } else if (8.0..=22.0).contains(&cur.wind_speed_10m) && !wet_now {
        score += 4.0;
    }

    let final_score = clamp_score(score);
    let level = score_to_level(final_score);

    let humidity_value = match avg_humidity_12h {
        Some(avg) => format!(
            "当前 {:.0}%（未来12h均值 {:.0}%）",
            cur.relative_humidity_2m, avg
        ),
        None => format!("{:.0}%", cur.relative_humidity_2m),
    };

    let mut evidence = Vec::with_capacity(5);
    evidence.push(WeatherEvidence {
        metric: "相对湿度".to_string(),
        value: humidity_value,
        impact: if effective_humidity >= 80.0 {
            "空气潮湿，水分蒸发缓慢且衣物易返潮发味".to_string()
        } else if effective_humidity >= 65.0 {
            "湿度略高，厚重织物需要较长晾干时间".to_string()
        } else {
            "空气干爽，非常利于织物快速蒸发水分".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "未来12h降水风险".to_string(),
        value: match (max_prob_12h, total_precip_12h) {
            (Some(p), Some(mm)) => format!("最高概率 {:.0}% / 预计 {:.1} mm", p, mm),
            (Some(p), None) => format!("最高概率 {:.0}%", p),
            _ => format!("当前 {}（{:.1} mm）", wmo_weather_description(cur.weather_code), cur.precipitation),
        },
        impact: if wet_now || max_prob_12h.is_some_and(|p| p >= 50.0) {
            "明显降雨风险，室外晾晒极易淋湿".to_string()
        } else if max_prob_12h.is_some_and(|p| p >= 25.0) {
            "存在局地阵雨可能，建议在有遮雨棚的阳台晾晒".to_string()
        } else {
            "无明显降雨信号，可放心安排室外晾晒".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "天空云量".to_string(),
        value: format!("{:.0}%", cur.cloud_cover),
        impact: if cur.cloud_cover <= 35.0 {
            "日照充足，适合晾晒被褥与厚衣物".to_string()
        } else if cur.cloud_cover <= 70.0 {
            "云量适中，有间歇日照辅助干燥".to_string()
        } else {
            "云层厚重，缺少直射阳光，主要依靠通风晾干".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "紫外线光照".to_string(),
        value: uv
            .map(|u| format!("{:.1}（{}）", u, uv_level_label(u)))
            .unwrap_or_else(|| "暂无实测数据".to_string()),
        impact: match uv {
            Some(u) if u >= 4.0 => "紫外线充足，有助于自然除菌除螨".to_string(),
            Some(_) => "紫外线偏弱，除湿效果以风力通风为主".to_string(),
            None => "未获取紫外线读数，可结合云量判断光照".to_string(),
        },
    });
    evidence.push(WeatherEvidence {
        metric: "通风风速".to_string(),
        value: format!(
            "{}（阵风 {}）",
            format_wind(cur.wind_speed_10m, wind_unit),
            format_wind(cur.wind_gusts_10m, wind_unit)
        ),
        impact: if cur.wind_gusts_10m >= 40.0 || cur.wind_speed_10m >= 28.0 {
            "风力过强，室外晾晒需加防风衣夹以防吹落".to_string()
        } else if cur.wind_speed_10m >= 8.0 {
            "微风至和风通风良好，可加快衣物脱水干燥".to_string()
        } else {
            "风速偏弱，建议拉开衣架间距提升通风效率".to_string()
        },
    });

    let mut tips = Vec::new();
    if final_score < 45 {
        tips.push("建议改为室内通风处晾晒，或配合除湿机、烘干机加速干衣。".to_string());
    } else if final_score >= 80 {
        tips.push("光照与干爽度俱佳，非常适合清洗晾晒床单、被褥及厚外套。".to_string());
    } else {
        tips.push("可正常晾晒日常衣物，建议选择阳光通风阳台并留意傍晚前收回。".to_string());
    }
    if cur.wind_gusts_10m >= 40.0 {
        tips.push(format!(
            "阵风达 {}，室外衣架务必使用防风扣固定。",
            format_wind(cur.wind_gusts_10m, wind_unit)
        ));
    }
    if cur.temperature_2m < 5.0 {
        tips.push(format!(
            "当前气温仅 {}，低温下水分蒸发慢，建议尽量利用午间升温时段晾晒。",
            format_temp(cur.temperature_2m, temp_unit)
        ));
    }

    let summary = format!(
        "洗晒指数 {}/100（{}）：相对湿度 {:.0}%，云量 {:.0}%，风速 {}。",
        final_score,
        level,
        cur.relative_humidity_2m,
        cur.cloud_cover,
        format_wind(cur.wind_speed_10m, wind_unit)
    );

    LifestyleRecommendation {
        id: 0,
        city_id: city.id,
        category: "laundry".to_string(),
        score: final_score,
        level: level.to_string(),
        title: format!("洗晒指数 · {}", level),
        summary,
        tips,
        ai_explanation: None,
        evidence,
        data_source: LIFESTYLE_DATA_SOURCE.to_string(),
        computed_at: computed_at.to_string(),
    }
}

// ============================================================================
// 5. Photography (摄影指数)
// ============================================================================

fn compute_photography(
    city: &City,
    bundle: &WeatherBundle,
    _temp_unit: &str,
    wind_unit: &str,
    computed_at: &str,
) -> LifestyleRecommendation {
    let cur = &bundle.current;
    let next_12h = extract_upcoming_hours(bundle, 12);
    let max_prob_12h = max_rain_probability(&next_12h);
    let visibility = cur
        .visibility
        .or_else(|| next_12h.first().and_then(|p| p.visibility));
    let today = bundle.daily.first();
    let sunrise_raw = today.and_then(|d| d.sunrise.as_deref());
    let sunset_raw = today.and_then(|d| d.sunset.as_deref());

    let mut score = 92.0_f64;

    // Cloud cover: dramatic partly-cloudy skies (20%..=65%) score highest for rich light/sunsets
    if (20.0..=65.0).contains(&cur.cloud_cover) {
        score += 8.0;
    } else if cur.cloud_cover < 20.0 {
        score += 4.0;
    } else if cur.cloud_cover <= 85.0 {
        score -= 8.0;
    } else {
        score -= 18.0;
    }

    // Visibility / atmospheric clarity
    if let Some(vis) = visibility {
        if vis < 3000.0 {
            score -= 28.0;
        } else if vis < 8000.0 {
            score -= 14.0;
        } else if vis < 15000.0 {
            score -= 4.0;
        }
    }

    // Precipitation risk to camera gear
    let severe_precip = cur.precipitation >= 3.0 || is_thunderstorm_code(cur.weather_code);
    let active_precip = cur.precipitation > 0.0
        || cur.snowfall > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code);
    if severe_precip {
        score -= 45.0;
    } else if active_precip {
        score -= 22.0;
    } else if max_prob_12h.is_some_and(|p| p >= 60.0) {
        score -= 10.0;
    }

    // Wind stability for tripods and telephoto shooting
    if cur.wind_gusts_10m >= 45.0 || cur.wind_speed_10m >= 30.0 {
        score -= 20.0;
    } else if cur.wind_gusts_10m >= 32.0 || cur.wind_speed_10m >= 20.0 {
        score -= 9.0;
    }

    let final_score = clamp_score(score);
    let level = score_to_level(final_score);

    let golden_hour_text = format_golden_hour_evidence(sunrise_raw, sunset_raw);

    let mut evidence = Vec::with_capacity(5);
    evidence.push(WeatherEvidence {
        metric: "天空云量层次".to_string(),
        value: format!("{:.0}%", cur.cloud_cover),
        impact: if (20.0..=65.0).contains(&cur.cloud_cover) {
            "云层层次丰富，极易出现丁达尔光束与朝晚霞".to_string()
        } else if cur.cloud_cover < 20.0 {
            "天空通透洁净，适合建筑风光与星空拍摄".to_string()
        } else if cur.cloud_cover <= 85.0 {
            "云量偏多，柔和漫射光较适合人像与街拍".to_string()
        } else {
            "厚重阴云削弱光影反差，风光层次相对平淡".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "大气能见度".to_string(),
        value: visibility
            .map(format_visibility)
            .unwrap_or_else(|| "暂无能见度实测".to_string()),
        impact: match visibility {
            Some(v) if v >= 15000.0 => "空气极度通透，远景与城市天际线清晰锐利".to_string(),
            Some(v) if v >= 8000.0 => "通透度良好，适合中远景风光创作".to_string(),
            Some(v) if v >= 3000.0 => "存在轻度雾霭，远景反差略有下降".to_string(),
            Some(_) => "雾气较重，远景受限，可转拍近景氛围感题材".to_string(),
            None => "当前未提供能见度读数，建议实地观察空气通透度".to_string(),
        },
    });
    evidence.push(WeatherEvidence {
        metric: "黄金时段 (日出 / 日落)".to_string(),
        value: golden_hour_text.clone(),
        impact: if sunrise_raw.is_some() || sunset_raw.is_some() {
            "日出后与日落前约 1 小时色温柔和，最利于出片".to_string()
        } else {
            "当前日预报未包含日出日落时刻，请按本地天色把握黄金光线".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "降水与器材安全".to_string(),
        value: format!(
            "{}，实时降水 {:.1} mm",
            wmo_weather_description(cur.weather_code),
            cur.precipitation
        ),
        impact: if severe_precip {
            "强降水或雷暴对机身镜头风险高，不建议露天架机".to_string()
        } else if active_precip {
            "存在雨雪，拍摄需加装防雨罩并注意镜头起雾".to_string()
        } else {
            "天气干燥，器材无需额外防雨负担".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "风速稳定性".to_string(),
        value: format!(
            "{}（阵风 {}）",
            format_wind(cur.wind_speed_10m, wind_unit),
            format_wind(cur.wind_gusts_10m, wind_unit)
        ),
        impact: if cur.wind_gusts_10m >= 40.0 || cur.wind_speed_10m >= 28.0 {
            "阵风明显，长曝光脚架与无人机航拍稳定性受限".to_string()
        } else if cur.wind_gusts_10m >= 28.0 {
            "存在一定阵风，慢门拍摄建议压重三脚架".to_string()
        } else {
            "风力平缓，利于三脚架慢门与航拍稳像".to_string()
        },
    });

    let mut tips = Vec::new();
    if sunrise_raw.is_some() || sunset_raw.is_some() {
        tips.push(format!("黄金光线参考：{}，建议提前 20 分钟抵达机位构图。", golden_hour_text));
    }
    if (20.0..=65.0).contains(&cur.cloud_cover) {
        tips.push("云量处于 20%~65% 黄金区间，日落前后可重点守候晚霞与云层光影。".to_string());
    } else if cur.cloud_cover > 85.0 {
        tips.push("阴天漫射光均匀，适合转拍人像特写、人文街拍或建筑细节。".to_string());
    } else {
        tips.push("天空晴朗通透，可搭配偏振镜（CPL）压暗天空并提升色彩饱和度。".to_string());
    }
    if active_precip {
        tips.push("注意给相机与镜头做好防雨防潮保护，避免频繁在雨中更换镜头。".to_string());
    }
    if cur.wind_gusts_10m >= 35.0 {
        tips.push("阵风偏大，使用三脚架拍摄慢门时请挂重物配重并谨慎放飞无人机。".to_string());
    }

    let summary = format!(
        "摄影指数 {}/100（{}）：云量 {:.0}%，{}，黄金时段 {}。",
        final_score,
        level,
        cur.cloud_cover,
        visibility
            .map(|v| format!("能见度 {}", format_visibility(v)))
            .unwrap_or_else(|| wmo_weather_description(cur.weather_code).to_string()),
        golden_hour_text
    );

    LifestyleRecommendation {
        id: 0,
        city_id: city.id,
        category: "photography".to_string(),
        score: final_score,
        level: level.to_string(),
        title: format!("摄影指数 · {}", level),
        summary,
        tips,
        ai_explanation: None,
        evidence,
        data_source: LIFESTYLE_DATA_SOURCE.to_string(),
        computed_at: computed_at.to_string(),
    }
}

// ============================================================================
// 6. Outdoor (户外活动指数)
// ============================================================================

fn compute_outdoor(
    city: &City,
    bundle: &WeatherBundle,
    temp_unit: &str,
    wind_unit: &str,
    computed_at: &str,
) -> LifestyleRecommendation {
    let cur = &bundle.current;
    let feels = cur.apparent_temperature;
    let next_12h = extract_upcoming_hours(bundle, 12);
    let max_prob_12h = max_rain_probability(&next_12h)
        .or_else(|| bundle.daily.first().and_then(|d| d.precipitation_probability_max));
    let uv = resolve_current_uv(bundle);
    let aq = bundle.air_quality.as_ref();
    let us_aqi = aq.and_then(|a| a.us_aqi);
    let eu_aqi = aq.and_then(|a| a.european_aqi);
    let pm25 = aq.and_then(|a| a.pm2_5);

    let mut score = 100.0_f64;

    // Composite temperature comfort (ideal 15..=25 °C)
    if feels < 15.0 {
        score -= ((15.0 - feels) * 2.3).min(45.0);
    } else if feels > 25.0 {
        score -= ((feels - 25.0) * 3.2).min(48.0);
    }

    // Precipitation risk
    let severe_precip = cur.precipitation >= 4.0 || is_thunderstorm_code(cur.weather_code);
    let active_precip = cur.precipitation > 0.0
        || cur.snowfall > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code);
    if severe_precip {
        score -= 50.0;
    } else if active_precip {
        score -= 32.0;
    } else if max_prob_12h.is_some_and(|p| p >= 65.0) {
        score -= 22.0;
    } else if max_prob_12h.is_some_and(|p| p >= 40.0) {
        score -= 12.0;
    } else if max_prob_12h.is_some_and(|p| p >= 25.0) {
        score -= 5.0;
    }

    // AQI
    if us_aqi.is_some_and(|v| v > 150.0) || pm25.is_some_and(|v| v > 75.0) {
        score -= 40.0;
    } else if us_aqi.is_some_and(|v| v > 100.0)
        || eu_aqi.is_some_and(|v| v > 60.0)
        || pm25.is_some_and(|v| v > 35.0)
    {
        score -= 20.0;
    } else if us_aqi.is_some_and(|v| v > 50.0) || eu_aqi.is_some_and(|v| v > 40.0) {
        score -= 6.0;
    }

    // UV
    if let Some(u) = uv {
        if u >= 8.0 {
            score -= 16.0;
        } else if u >= 6.0 {
            score -= 9.0;
        }
    }

    // Wind
    if cur.wind_gusts_10m >= 45.0 || cur.wind_speed_10m >= 30.0 {
        score -= 20.0;
    } else if cur.wind_gusts_10m >= 32.0 || cur.wind_speed_10m >= 20.0 {
        score -= 9.0;
    }

    let final_score = clamp_score(score);
    let level = score_to_level(final_score);
    let (aq_value, aq_impact) = format_air_quality_evidence(us_aqi, eu_aqi, pm25);

    let mut evidence = Vec::with_capacity(5);
    evidence.push(WeatherEvidence {
        metric: "综合体感温度".to_string(),
        value: format_temp(feels, temp_unit),
        impact: if (15.0..=25.0).contains(&feels) {
            "体感舒适宜人，非常适合公园漫步、露营与郊游".to_string()
        } else if feels < 5.0 {
            "户外偏冷，需严格控制停留时长并做好保暖".to_string()
        } else if feels > 30.0 {
            "高温闷热，应尽量选择阴凉区域并缩短暴晒时间".to_string()
        } else {
            "温度尚可，合理增减衣物即可舒适开展户外活动".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "降水风险".to_string(),
        value: match max_prob_12h {
            Some(p) => format!(
                "{}，当前 {:.1} mm / 未来12h概率 {:.0}%",
                wmo_weather_description(cur.weather_code),
                cur.precipitation,
                p
            ),
            None => format!(
                "{}，当前降水 {:.1} mm",
                wmo_weather_description(cur.weather_code),
                cur.precipitation
            ),
        },
        impact: if active_precip {
            "当前存在降水，建议将露营、野餐等活动改至室内".to_string()
        } else if max_prob_12h.is_some_and(|p| p >= 50.0) {
            "降雨概率偏高，户外行程务必预留室内避雨备选方案".to_string()
        } else {
            "降雨干扰低，适合户外长时间停留".to_string()
        },
    });
    evidence.push(WeatherEvidence {
        metric: "空气质量".to_string(),
        value: aq_value,
        impact: aq_impact,
    });
    evidence.push(WeatherEvidence {
        metric: "紫外线指数".to_string(),
        value: uv
            .map(|u| format!("{:.1}（{}）", u, uv_level_label(u)))
            .unwrap_or_else(|| "暂无实测数据".to_string()),
        impact: match uv {
            Some(u) if u >= 8.0 => "紫外线很强，露营与郊游请备天幕遮阳与高倍防晒".to_string(),
            Some(u) if u >= 6.0 => "紫外线偏强，户外活动注意补涂防晒并佩戴墨镜".to_string(),
            Some(_) => "紫外线温和，日间户外体验舒适".to_string(),
            None => "当前未提供紫外线读数".to_string(),
        },
    });
    evidence.push(WeatherEvidence {
        metric: "风力环境".to_string(),
        value: format!(
            "{}（阵风 {}）",
            format_wind(cur.wind_speed_10m, wind_unit),
            format_wind(cur.wind_gusts_10m, wind_unit)
        ),
        impact: if cur.wind_gusts_10m >= 42.0 || cur.wind_speed_10m >= 28.0 {
            "阵风强劲，不利于搭设帐篷天幕或水上休闲活动".to_string()
        } else if cur.wind_gusts_10m >= 28.0 {
            "风力稍明显，户外野餐与露营需加固防风地钉".to_string()
        } else {
            "微风轻拂，户外休闲体验佳".to_string()
        },
    });

    let mut tips = Vec::new();
    if final_score >= 80 {
        tips.push("各项气象指标均衡友好，非常适合郊游、露营、公园野餐或家庭户外休闲。".to_string());
    } else if final_score >= 55 {
        tips.push("总体可开展户外休闲活动，建议避开风口或正午强光照时段。".to_string());
    } else {
        tips.push("户外舒适度欠佳，建议优先安排博物馆、咖啡馆或室内运动等替代计划。".to_string());
    }
    if max_prob_12h.is_some_and(|p| p >= 40.0) || active_precip {
        tips.push("出行请随身携带轻便雨具与防水垫，提前规划附近避雨场所。".to_string());
    }
    if uv.is_some_and(|u| u >= 6.0) {
        tips.push("户外停留超过 30 分钟时请每 2 小时补涂防晒霜，并备足饮用水。".to_string());
    }

    let summary = format!(
        "户外活动指数 {}/100（{}）：体感 {}，{}，风速 {}。",
        final_score,
        level,
        format_temp(feels, temp_unit),
        wmo_weather_description(cur.weather_code),
        format_wind(cur.wind_speed_10m, wind_unit)
    );

    LifestyleRecommendation {
        id: 0,
        city_id: city.id,
        category: "outdoor".to_string(),
        score: final_score,
        level: level.to_string(),
        title: format!("户外活动指数 · {}", level),
        summary,
        tips,
        ai_explanation: None,
        evidence,
        data_source: LIFESTYLE_DATA_SOURCE.to_string(),
        computed_at: computed_at.to_string(),
    }
}

// ============================================================================
// Formatting, Scoring & Timestamp Helpers
// ============================================================================

fn clamp_score(raw: f64) -> i32 {
    if !raw.is_finite() {
        return 50;
    }
    raw.clamp(0.0, 100.0).round() as i32
}

fn score_to_level(score: i32) -> &'static str {
    match score {
        85..=100 => "非常适宜",
        70..=84 => "适宜",
        55..=69 => "较适宜",
        35..=54 => "需注意",
        _ => "不建议",
    }
}

fn category_display_name(category: &str) -> &'static str {
    match category {
        "clothing" => "穿衣指数",
        "exercise" => "运动指数",
        "commute" => "出行指数",
        "laundry" => "洗晒指数",
        "photography" => "摄影指数",
        "outdoor" => "户外活动指数",
        _ => "生活指数",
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

fn format_temp(temp_c: f64, unit: &str) -> String {
    if unit.eq_ignore_ascii_case("fahrenheit") {
        format!("{:.1}°F", temp_c * 9.0 / 5.0 + 32.0)
    } else {
        format!("{:.1}°C", temp_c)
    }
}

fn format_temp_diff(diff_c: f64, unit: &str) -> String {
    if unit.eq_ignore_ascii_case("fahrenheit") {
        format!("{:.1}°F", diff_c * 9.0 / 5.0)
    } else {
        format!("{:.1}°C", diff_c)
    }
}

fn format_wind(speed_kmh: f64, unit: &str) -> String {
    match unit.trim().to_ascii_lowercase().as_str() {
        "ms" | "m/s" => format!("{:.1} m/s", speed_kmh / 3.6),
        "mph" => format!("{:.1} mph", speed_kmh * 0.621371),
        _ => format!("{:.1} km/h", speed_kmh),
    }
}

fn format_visibility(meters: f64) -> String {
    if meters >= 1000.0 {
        format!("{:.1} km", meters / 1000.0)
    } else {
        format!("{:.0} m", meters)
    }
}

fn uv_level_label(uv: f64) -> &'static str {
    if uv < 3.0 {
        "低"
    } else if uv < 6.0 {
        "中等"
    } else if uv < 8.0 {
        "高"
    } else if uv < 11.0 {
        "很高"
    } else {
        "极高"
    }
}

fn us_aqi_level_label(aqi: f64) -> &'static str {
    if aqi <= 50.0 {
        "优"
    } else if aqi <= 100.0 {
        "良"
    } else if aqi <= 150.0 {
        "轻度污染"
    } else if aqi <= 200.0 {
        "中度污染"
    } else if aqi <= 300.0 {
        "重度污染"
    } else {
        "严重污染"
    }
}

fn eu_aqi_level_label(aqi: f64) -> &'static str {
    if aqi <= 20.0 {
        "优"
    } else if aqi <= 40.0 {
        "良"
    } else if aqi <= 60.0 {
        "中等"
    } else if aqi <= 80.0 {
        "较差"
    } else if aqi <= 100.0 {
        "差"
    } else {
        "极差"
    }
}

fn format_air_quality_evidence(
    us_aqi: Option<f64>,
    eu_aqi: Option<f64>,
    pm25: Option<f64>,
) -> (String, String) {
    let mut parts = Vec::new();
    if let Some(v) = us_aqi {
        parts.push(format!("US AQI {:.0}（{}）", v, us_aqi_level_label(v)));
    }
    if let Some(v) = eu_aqi {
        parts.push(format!("EU AQI {:.0}（{}）", v, eu_aqi_level_label(v)));
    }
    if let Some(v) = pm25 {
        parts.push(format!("PM2.5 {:.1} µg/m³", v));
    }

    if parts.is_empty() {
        return (
            "暂无空气质量监测数据".to_string(),
            "当前接口未返回 AQI/PM2.5 读数，未对空气质量做额外加减分".to_string(),
        );
    }

    let impact = if us_aqi.is_some_and(|v| v > 150.0) || pm25.is_some_and(|v| v > 75.0) {
        "空气污染较重，显著不利于户外呼吸健康，建议转室内".to_string()
    } else if us_aqi.is_some_and(|v| v > 100.0)
        || eu_aqi.is_some_and(|v| v > 60.0)
        || pm25.is_some_and(|v| v > 35.0)
    {
        "空气质量一般，敏感人群需减少长时间户外暴露".to_string()
    } else if us_aqi.is_some_and(|v| v > 50.0) || eu_aqi.is_some_and(|v| v > 40.0) {
        "空气质量良好，大多数人群可正常户外活动".to_string()
    } else {
        "空气清新优质，呼吸舒适度极佳".to_string()
    };

    (parts.join("，"), impact)
}

fn is_rain_or_storm_code(code: i32) -> bool {
    matches!(code, 51..=67 | 80..=82 | 95..=99)
}

fn is_snow_code(code: i32) -> bool {
    matches!(code, 71..=77 | 85..=86)
}

fn is_thunderstorm_code(code: i32) -> bool {
    matches!(code, 95..=99)
}

fn resolve_current_uv(bundle: &WeatherBundle) -> Option<f64> {
    bundle
        .current
        .uv_index
        .or_else(|| bundle.air_quality.as_ref().and_then(|a| a.uv_index))
        .or_else(|| bundle.daily.first().and_then(|d| d.uv_index_max))
}

fn extract_upcoming_hours(bundle: &WeatherBundle, count: usize) -> Vec<&HourlyForecastPoint> {
    if bundle.hourly.is_empty() || count == 0 {
        return Vec::new();
    }
    let current_prefix = hour_prefix(&bundle.current.time);
    let upcoming: Vec<&HourlyForecastPoint> = bundle
        .hourly
        .iter()
        .filter(|pt| hour_prefix(&pt.time).cmp(current_prefix) != Ordering::Less)
        .take(count)
        .collect();

    if upcoming.is_empty() {
        bundle.hourly.iter().take(count).collect()
    } else {
        upcoming
    }
}

fn hour_prefix(ts: &str) -> &str {
    ts.get(..13).unwrap_or(ts)
}

fn short_hour_label(ts: &str) -> String {
    if let Some((date_part, time_part)) = ts.split_once('T').or_else(|| ts.split_once(' ')) {
        let short_date = date_part.get(5..10).unwrap_or(date_part);
        let short_time = time_part.get(..5).unwrap_or(time_part);
        format!("{} {}", short_date, short_time)
    } else {
        ts.to_string()
    }
}

fn max_rain_probability(hours: &[&HourlyForecastPoint]) -> Option<f64> {
    hours
        .iter()
        .filter_map(|p| p.precipitation_probability)
        .filter(|v| v.is_finite())
        .max_by(f64::total_cmp)
}

fn peak_rain_hour<'a>(hours: &[&'a HourlyForecastPoint]) -> Option<(&'a HourlyForecastPoint, f64)> {
    hours
        .iter()
        .filter_map(|p| {
            p.precipitation_probability
                .filter(|v| v.is_finite())
                .map(|prob| (*p, prob))
        })
        .max_by(|a, b| a.1.total_cmp(&b.1))
}

fn sum_precipitation(hours: &[&HourlyForecastPoint]) -> Option<f64> {
    let mut sum = 0.0;
    let mut count = 0usize;
    for pt in hours {
        if let Some(mm) = pt.precipitation.filter(|v| v.is_finite()) {
            sum += mm;
            count += 1;
        }
    }
    if count > 0 {
        Some(sum)
    } else {
        None
    }
}

fn average_optional<I: Iterator<Item = f64>>(iter: I) -> Option<f64> {
    let mut sum = 0.0;
    let mut count = 0usize;
    for val in iter {
        if val.is_finite() {
            sum += val;
            count += 1;
        }
    }
    if count > 0 {
        Some(sum / count as f64)
    } else {
        None
    }
}

fn parse_naive_timestamp(ts: &str) -> Option<NaiveDateTime> {
    let trimmed = ts.trim();
    let base = trimmed.get(..19).unwrap_or(trimmed);
    NaiveDateTime::parse_from_str(base, "%Y-%m-%dT%H:%M:%S")
        .or_else(|_| {
            let short = trimmed.get(..16).unwrap_or(trimmed);
            NaiveDateTime::parse_from_str(short, "%Y-%m-%dT%H:%M")
        })
        .or_else(|_| NaiveDateTime::parse_from_str(base, "%Y-%m-%d %H:%M:%S"))
        .or_else(|_| {
            let short = trimmed.get(..16).unwrap_or(trimmed);
            NaiveDateTime::parse_from_str(short, "%Y-%m-%d %H:%M")
        })
        .ok()
}

fn format_golden_hour_evidence(sunrise: Option<&str>, sunset: Option<&str>) -> String {
    let mut parts = Vec::new();
    if let Some(sr) = sunrise {
        if let Some(dt) = parse_naive_timestamp(sr) {
            let end = dt + Duration::minutes(60);
            parts.push(format!(
                "日出 {}（晨光 {}-{}）",
                dt.format("%H:%M"),
                dt.format("%H:%M"),
                end.format("%H:%M")
            ));
        } else {
            parts.push(format!("日出 {}", short_hour_label(sr)));
        }
    }
    if let Some(ss) = sunset {
        if let Some(dt) = parse_naive_timestamp(ss) {
            let start = dt - Duration::minutes(60);
            parts.push(format!(
                "日落 {}（夕照 {}-{}）",
                dt.format("%H:%M"),
                start.format("%H:%M"),
                dt.format("%H:%M")
            ));
        } else {
            parts.push(format!("日落 {}", short_hour_label(ss)));
        }
    }
    if parts.is_empty() {
        "暂无日出日落时间数据".to_string()
    } else {
        parts.join(" / ")
    }
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;
    use crate::models::{AirQualityData, CurrentWeather, DailyForecastPoint};

    fn sample_city() -> City {
        City {
            id: 42,
            name: "Beijing".to_string(),
            local_name: Some("北京".to_string()),
            country: "China".to_string(),
            country_code: "CN".to_string(),
            admin1: "Beijing".to_string(),
            latitude: 39.9042,
            longitude: 116.4074,
            timezone: "Asia/Shanghai".to_string(),
            is_default: true,
            sort_order: 0,
            is_auto_located: false,
            created_at: "2026-05-01T00:00:00Z".to_string(),
            updated_at: "2026-05-01T00:00:00Z".to_string(),
        }
    }

    fn sample_pleasant_bundle(city: &City) -> WeatherBundle {
        WeatherBundle {
            city: city.clone(),
            timezone: "Asia/Shanghai".to_string(),
            utc_offset_seconds: 28800,
            current: CurrentWeather {
                time: "2026-05-10T10:00".to_string(),
                temperature_2m: 21.5,
                apparent_temperature: 20.8,
                relative_humidity_2m: 44.0,
                precipitation: 0.0,
                rain: 0.0,
                showers: 0.0,
                snowfall: 0.0,
                weather_code: 2,
                cloud_cover: 35.0,
                pressure_msl: 1016.0,
                wind_speed_10m: 12.0,
                wind_direction_10m: 135.0,
                wind_gusts_10m: 18.0,
                visibility: Some(18000.0),
                uv_index: Some(4.5),
                is_day: true,
            },
            hourly: vec![
                HourlyForecastPoint {
                    time: "2026-05-10T10:00".to_string(),
                    temperature_2m: 21.5,
                    apparent_temperature: Some(20.8),
                    precipitation_probability: Some(5.0),
                    precipitation: Some(0.0),
                    weather_code: 2,
                    wind_speed_10m: Some(12.0),
                    wind_direction_10m: Some(135.0),
                    relative_humidity_2m: Some(44.0),
                    uv_index: Some(4.5),
                    visibility: Some(18000.0),
                    is_day: true,
                },
                HourlyForecastPoint {
                    time: "2026-05-10T14:00".to_string(),
                    temperature_2m: 24.0,
                    apparent_temperature: Some(23.2),
                    precipitation_probability: Some(10.0),
                    precipitation: Some(0.0),
                    weather_code: 2,
                    wind_speed_10m: Some(14.0),
                    wind_direction_10m: Some(140.0),
                    relative_humidity_2m: Some(40.0),
                    uv_index: Some(5.2),
                    visibility: Some(20000.0),
                    is_day: true,
                },
            ],
            daily: vec![DailyForecastPoint {
                date: "2026-05-10".to_string(),
                weather_code: 2,
                temperature_2m_max: 24.5,
                temperature_2m_min: 15.0,
                sunrise: Some("2026-05-10T05:06".to_string()),
                sunset: Some("2026-05-10T19:18".to_string()),
                uv_index_max: Some(5.5),
                precipitation_sum: Some(0.0),
                precipitation_probability_max: Some(10.0),
                wind_speed_10m_max: Some(18.0),
                wind_direction_10m_dominant: Some(140.0),
            }],
            air_quality: Some(AirQualityData {
                time: "2026-05-10T10:00".to_string(),
                european_aqi: Some(18.0),
                us_aqi: Some(32.0),
                pm2_5: Some(9.2),
                pm10: Some(16.0),
                carbon_monoxide: None,
                nitrogen_dioxide: None,
                ozone: None,
                uv_index: Some(4.5),
                data_source: "open_meteo_air_quality".to_string(),
            }),
            data_source: "open_meteo_forecast".to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: "2026-05-10T10:01:00Z".to_string(),
            warning_message: None,
        }
    }

    fn sample_severe_bundle(city: &City) -> WeatherBundle {
        WeatherBundle {
            city: city.clone(),
            timezone: "Asia/Shanghai".to_string(),
            utc_offset_seconds: 28800,
            current: CurrentWeather {
                time: "2026-07-22T15:00".to_string(),
                temperature_2m: 34.0,
                apparent_temperature: 38.5,
                relative_humidity_2m: 91.0,
                precipitation: 8.5,
                rain: 8.5,
                showers: 0.0,
                snowfall: 0.0,
                weather_code: 95,
                cloud_cover: 96.0,
                pressure_msl: 998.0,
                wind_speed_10m: 42.0,
                wind_direction_10m: 200.0,
                wind_gusts_10m: 64.0,
                visibility: Some(700.0),
                uv_index: Some(9.2),
                is_day: true,
            },
            hourly: vec![HourlyForecastPoint {
                time: "2026-07-22T16:00".to_string(),
                temperature_2m: 32.0,
                apparent_temperature: Some(36.0),
                precipitation_probability: Some(92.0),
                precipitation: Some(12.0),
                weather_code: 95,
                wind_speed_10m: Some(40.0),
                wind_direction_10m: Some(200.0),
                relative_humidity_2m: Some(93.0),
                uv_index: Some(7.0),
                visibility: Some(600.0),
                is_day: true,
            }],
            daily: vec![DailyForecastPoint {
                date: "2026-07-22".to_string(),
                weather_code: 95,
                temperature_2m_max: 36.0,
                temperature_2m_min: 22.0,
                sunrise: Some("2026-07-22T05:05".to_string()),
                sunset: Some("2026-07-22T19:35".to_string()),
                uv_index_max: Some(9.5),
                precipitation_sum: Some(38.0),
                precipitation_probability_max: Some(95.0),
                wind_speed_10m_max: Some(45.0),
                wind_direction_10m_dominant: Some(200.0),
            }],
            air_quality: Some(AirQualityData {
                time: "2026-07-22T15:00".to_string(),
                european_aqi: Some(95.0),
                us_aqi: Some(185.0),
                pm2_5: Some(112.0),
                pm10: Some(160.0),
                carbon_monoxide: None,
                nitrogen_dioxide: None,
                ozone: None,
                uv_index: Some(9.2),
                data_source: "open_meteo_air_quality".to_string(),
            }),
            data_source: "open_meteo_forecast".to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: "2026-07-22T15:01:00Z".to_string(),
            warning_message: None,
        }
    }

    async fn spawn_mock_ai_server(status_line: &'static str, body: String) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 16384];
                let _ = stream.read(&mut buf).await;
                let resp = format!(
                    "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });
        format!("http://{addr}/v1")
    }

    #[test]
    fn computes_all_six_categories_with_bounds_and_traceable_evidence() {
        let city = sample_city();
        let bundle = sample_pleasant_bundle(&city);
        let recs = compute_lifestyle_recommendations(&city, &bundle, "celsius", "kmh");

        assert_eq!(recs.len(), 6);
        let categories: Vec<&str> = recs.iter().map(|r| r.category.as_str()).collect();
        assert_eq!(categories, ALL_LIFESTYLE_CATEGORIES);

        for rec in &recs {
            assert_eq!(rec.city_id, city.id);
            assert_eq!(rec.data_source, LIFESTYLE_DATA_SOURCE);
            assert!(
                (0..=100).contains(&rec.score),
                "score out of range for {}: {}",
                rec.category,
                rec.score
            );
            assert!(!rec.level.is_empty());
            assert!(!rec.title.is_empty());
            assert!(!rec.summary.is_empty());
            assert!(!rec.tips.is_empty());
            assert!(
                rec.evidence.len() >= 3,
                "{} must have at least 3 evidence items, got {}",
                rec.category,
                rec.evidence.len()
            );
            for ev in &rec.evidence {
                assert!(!ev.metric.trim().is_empty());
                assert!(!ev.value.trim().is_empty());
                assert!(!ev.impact.trim().is_empty());
            }
            assert!(!rec.computed_at.is_empty());
        }

        // Pleasant day with dramatic 35% clouds & 18km visibility should score high across categories
        let photo = recs.iter().find(|r| r.category == "photography").unwrap();
        assert!(photo.score >= 85);
        assert!(photo
            .evidence
            .iter()
            .any(|e| e.value.contains("05:06") && e.value.contains("19:18")));

        let laundry = recs.iter().find(|r| r.category == "laundry").unwrap();
        assert!(laundry.score >= 85);
    }

    #[test]
    fn severe_weather_clamps_scores_low_and_reflects_hazards() {
        let city = sample_city();
        let bundle = sample_severe_bundle(&city);
        let recs = compute_lifestyle_recommendations(&city, &bundle, "celsius", "kmh");

        assert_eq!(recs.len(), 6);
        for rec in &recs {
            assert!((0..=100).contains(&rec.score));
            assert!(rec.evidence.len() >= 3);
            assert!(
                rec.score <= 45,
                "severe storm should drive {} score low, got {}",
                rec.category,
                rec.score
            );
        }

        let commute = recs.iter().find(|r| r.category == "commute").unwrap();
        assert_eq!(commute.level, "不建议");
        assert!(commute.evidence.iter().any(|e| e.value.contains("700 m")));
    }

    #[test]
    fn respects_fahrenheit_and_wind_unit_formatting() {
        let city = sample_city();
        let bundle = sample_pleasant_bundle(&city);

        let recs_imperial = compute_lifestyle_recommendations(&city, &bundle, "fahrenheit", "mph");
        let clothing = recs_imperial
            .iter()
            .find(|r| r.category == "clothing")
            .unwrap();
        assert!(clothing.summary.contains("°F"));
        assert!(!clothing.summary.contains("°C"));
        assert!(clothing.evidence.iter().any(|e| e.value.contains("mph")));

        let recs_ms = compute_lifestyle_recommendations(&city, &bundle, "celsius", "ms");
        let commute = recs_ms.iter().find(|r| r.category == "commute").unwrap();
        assert!(commute.summary.contains("m/s"));
        assert!(commute.evidence.iter().any(|e| e.value.contains("m/s")));
    }

    #[tokio::test]
    async fn enrich_uses_ai_api_when_available_and_falls_back_cleanly() {
        let city = sample_city();
        let bundle = sample_pleasant_bundle(&city);
        let provider = AiProvider::new();

        // 1. No API key -> deterministic local grounded narrative
        let mut recs_local = compute_lifestyle_recommendations(&city, &bundle, "celsius", "kmh");
        let settings = UserSettings::default();
        let mode_local = enrich_with_optional_key(
            &provider,
            &settings,
            None,
            &city,
            &bundle,
            &mut recs_local,
        )
        .await;
        assert_eq!(mode_local, AI_MODE_LOCAL);
        for rec in &recs_local {
            let exp = rec.ai_explanation.as_deref().unwrap_or("");
            assert!(exp.contains("北京"));
            assert!(exp.contains(&format!("{}/100", rec.score)));
        }

        // 2. Valid API key + mock OpenAI response -> ai_api mode
        let ai_json_payload = r#"{"clothing":"北京体感20.8°C，温差适中，单层长袖或薄外套最合适。","exercise":"US AQI 32 且体感20.8°C，非常适合慢跑和骑行。","commute":"能见度18.0 km且未来12小时降水概率仅10%，出行顺畅。","laundry":"湿度44%且风速12.0 km/h，非常适合洗晒被褥。","photography":"35%云量配合18.0 km能见度，19:18日落前后最易出片。","outdoor":"温湿风均处于舒适区间，极适合郊游露营。"}"#;
        let completion_body = serde_json::json!({
            "model": "gpt-4o-mini",
            "choices": [{
                "message": {
                    "role": "assistant",
                    "content": format!("```json\n{}\n```", ai_json_payload)
                }
            }]
        })
        .to_string();
        let mock_url = spawn_mock_ai_server("200 OK", completion_body).await;
        let ai_settings = UserSettings {
            ai_base_url: mock_url,
            ..Default::default()
        };

        let mut recs_ai = compute_lifestyle_recommendations(&city, &bundle, "celsius", "kmh");
        let mode_ai = enrich_with_optional_key(
            &provider,
            &ai_settings,
            Some("sk-mock-key-12345"),
            &city,
            &bundle,
            &mut recs_ai,
        )
        .await;
        assert_eq!(mode_ai, AI_MODE_API);
        assert!(recs_ai[0]
            .ai_explanation
            .as_deref()
            .unwrap()
            .contains("20.8°C"));

        // 3. Upstream HTTP 500 -> graceful fallback to local_rule_engine
        let fail_url = spawn_mock_ai_server(
            "500 Internal Server Error",
            r#"{"error":{"message":"upstream down"}}"#.to_string(),
        )
        .await;
        let fail_settings = UserSettings {
            ai_base_url: fail_url,
            ..Default::default()
        };

        let mut recs_fallback = compute_lifestyle_recommendations(&city, &bundle, "celsius", "kmh");
        let mode_fallback = enrich_with_optional_key(
            &provider,
            &fail_settings,
            Some("sk-mock-key-12345"),
            &city,
            &bundle,
            &mut recs_fallback,
        )
        .await;
        assert_eq!(mode_fallback, AI_MODE_LOCAL);
        assert!(recs_fallback.iter().all(|r| r.ai_explanation.is_some()));
    }
}
