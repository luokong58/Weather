use std::cmp::Ordering;

use chrono::{Duration, NaiveDateTime, Utc};

use crate::models::{
    AiActionLog, CalendarEventItem, City, CopilotBriefing, HourlyForecastPoint,
    LifestyleRecommendation, ProactiveInsight, WeatherAlert, WeatherBundle,
};
use crate::services::rule_engine::wmo_weather_description;
use crate::services::secrets;

pub const COPILOT_MODE_AI_API: &str = "ai_api";
pub const COPILOT_MODE_LOCAL: &str = "local_rule_engine";

/// Generates strictly grounded proactive weather insights from real alerts, weather forecasts,
/// today's linked calendar events, and computed lifestyle recommendations.
///
/// Never fabricates weather measurements: when `bundle` is `None`, safely emits only insights
/// backed by real alerts / linked calendar events / lifestyle scores plus an informative notice
/// that live weather data has not yet been fetched.
pub fn generate_proactive_insights(
    city: &City,
    bundle: Option<&WeatherBundle>,
    alerts: &[WeatherAlert],
    today_events: &[CalendarEventItem],
    lifestyle: &[LifestyleRecommendation],
) -> Vec<ProactiveInsight> {
    let city_name = city_display_name(city);
    let mut insights: Vec<ProactiveInsight> = Vec::new();
    let mut has_hazard = false;

    // 1. Active official weather alerts -> severity = "warning"
    let mut active_alerts: Vec<&WeatherAlert> = alerts
        .iter()
        .filter(|a| is_active_alert_status(&a.status))
        .collect();
    active_alerts.sort_by_key(|a| alert_severity_rank(&a.severity));

    for alert in active_alerts.into_iter().take(3) {
        has_hazard = true;
        let headline = if !alert.headline.trim().is_empty() {
            alert.headline.trim()
        } else if !alert.description.trim().is_empty() {
            alert.description.trim()
        } else {
            alert.event.trim()
        };

        let mut body = format!("官方预警：{}。", headline);
        if !alert.area_desc.trim().is_empty() {
            body.push_str(&format!("覆盖区域：{}。", alert.area_desc.trim()));
        }
        if let Some(inst) = alert
            .instruction
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            body.push_str(&format!("防御指引：{}", inst));
        }

        let source = if alert.provider.trim().is_empty() {
            "weather_alerts".to_string()
        } else {
            format!("weather_alert:{}", alert.provider.trim())
        };

        insights.push(ProactiveInsight {
            id: format!("alert-{}-{}", city.id, alert.alert_uid),
            severity: "warning".to_string(),
            title: format!("气象预警 · {}（{}）", alert.event, alert.severity),
            body,
            suggested_prompt: format!(
                "{} 当前生效「{}」气象预警，请结合预警内容给出通勤安全与防灾行动建议。",
                city_name, alert.event
            ),
            intent: "commute".to_string(),
            data_source: source,
        });
    }

    // 2. Real-time & short-term forecast insights (strictly when bundle is present)
    if let Some(b) = bundle {
        let cur = &b.current;
        let next_12h = extract_upcoming_hours(b, 12);
        let bundle_source = if b.data_source.trim().is_empty() {
            "open_meteo_forecast".to_string()
        } else {
            b.data_source.clone()
        };

        // 2a. High upcoming rain probability (>= 50% in next 12h) -> severity = "advisory"
        if let Some((peak_pt, peak_prob)) = peak_rain_hour(&next_12h).filter(|(_, p)| *p >= 50.0) {
            has_hazard = true;
            let local_hour = short_hour_label(&peak_pt.time);
            let total_mm = sum_precipitation(&next_12h);
            let mm_clause = total_mm
                .map(|mm| format!("，预计未来12小时累计降水量约 {:.1} mm", mm))
                .unwrap_or_default();

            insights.push(ProactiveInsight {
                id: format!("rain-12h-{}", city.id),
                severity: "advisory".to_string(),
                title: format!("未来12小时降雨提醒（最高 {:.0}%）", peak_prob),
                body: format!(
                    "{} 本地时间 {} 降水概率将升至 {:.0}%（{}）{}。外出通勤建议随身携带雨具并提前规划防雨路线。",
                    city_name,
                    local_hour,
                    peak_prob,
                    wmo_weather_description(peak_pt.weather_code),
                    mm_clause
                ),
                suggested_prompt: format!(
                    "{} 在本地时间 {} 附近降水概率达到 {:.0}%，请详细分析未来降雨时段并给出带伞与通勤建议。",
                    city_name, local_hour, peak_prob
                ),
                intent: "rain_risk".to_string(),
                data_source: bundle_source.clone(),
            });
        } else if cur.precipitation > 0.0
            || cur.snowfall > 0.0
            || is_rain_or_storm_code(cur.weather_code)
            || is_snow_code(cur.weather_code)
        {
            has_hazard = true;
            insights.push(ProactiveInsight {
                id: format!("precip-now-{}", city.id),
                severity: "advisory".to_string(),
                title: format!("当前正在{}，出门请备雨具", wmo_weather_description(cur.weather_code)),
                body: format!(
                    "{} 实时监测显示当前{}，降水量 {:.1} mm（降雪 {:.1} cm），路面湿滑请注意出行安全。",
                    city_name,
                    wmo_weather_description(cur.weather_code),
                    cur.precipitation,
                    cur.snowfall
                ),
                suggested_prompt: format!(
                    "{} 当前正在{}，请结合实况给出通勤交通与防滑防雨建议。",
                    city_name,
                    wmo_weather_description(cur.weather_code)
                ),
                intent: "rain_risk".to_string(),
                data_source: bundle_source.clone(),
            });
        }

        // 2b. Large diurnal temp swing (>= 10°C) or freezing / heat conditions
        if let Some(today) = b.daily.first() {
            let min_t = today.temperature_2m_min;
            let max_t = today.temperature_2m_max;
            let spread = (max_t - min_t).abs();

            if spread >= 10.0 {
                has_hazard = true;
                insights.push(ProactiveInsight {
                    id: format!("temp-swing-{}", city.id),
                    severity: "advisory".to_string(),
                    title: format!("昼夜温差较大（{:.1}°C），注意分层穿搭", spread),
                    body: format!(
                        "{} 今日最低 {:.1}°C、最高 {:.1}°C，日温差达 {:.1}°C（当前 {:.1}°C，体感 {:.1}°C）。建议采用洋葱式多层穿搭，早晚及时增添保暖外套。",
                        city_name, min_t, max_t, spread, cur.temperature_2m, cur.apparent_temperature
                    ),
                    suggested_prompt: format!(
                        "{} 今日最低 {:.1}°C、最高 {:.1}°C（温差 {:.1}°C），请给出早晚与午间的分层穿衣建议。",
                        city_name, min_t, max_t, spread
                    ),
                    intent: "clothing".to_string(),
                    data_source: bundle_source.clone(),
                });
            }

            let is_freezing =
                min_t <= 0.0 || cur.temperature_2m <= 0.0 || cur.apparent_temperature <= 0.0;
            let is_heat = max_t >= 33.0
                || cur.temperature_2m >= 33.0
                || cur.apparent_temperature >= 33.0;

            if is_freezing {
                has_hazard = true;
                let severity = if min_t <= -10.0 || cur.apparent_temperature <= -10.0 {
                    "warning"
                } else {
                    "advisory"
                };
                insights.push(ProactiveInsight {
                    id: format!("temp-freezing-{}", city.id),
                    severity: severity.to_string(),
                    title: format!("低温冰冻健康提示（最低 {:.1}°C）", min_t),
                    body: format!(
                        "{} 今日气温区间 {:.1}°C ~ {:.1}°C（当前 {:.1}°C，体感 {:.1}°C），处于冰点及以下，请注意防寒保暖、防范道路结冰及心脑血管受冷刺激。",
                        city_name, min_t, max_t, cur.temperature_2m, cur.apparent_temperature
                    ),
                    suggested_prompt: format!(
                        "{} 今日最低气温降至 {:.1}°C，请给出防寒穿衣、室内保暖与防滑出行建议。",
                        city_name, min_t
                    ),
                    intent: "clothing".to_string(),
                    data_source: bundle_source.clone(),
                });
            } else if is_heat {
                has_hazard = true;
                let severity = if max_t >= 37.0 || cur.apparent_temperature >= 37.0 {
                    "warning"
                } else {
                    "advisory"
                };
                insights.push(ProactiveInsight {
                    id: format!("temp-heat-{}", city.id),
                    severity: severity.to_string(),
                    title: format!("高温防暑健康提示（最高 {:.1}°C）", max_t),
                    body: format!(
                        "{} 今日气温区间 {:.1}°C ~ {:.1}°C（当前 {:.1}°C，体感 {:.1}°C），高温热应激明显，请避免午后长时间暴晒并及时补充电解质与水分。",
                        city_name, min_t, max_t, cur.temperature_2m, cur.apparent_temperature
                    ),
                    suggested_prompt: format!(
                        "{} 今日最高气温可达 {:.1}°C（体感 {:.1}°C），请给出防暑降温与户外避暑建议。",
                        city_name, max_t, cur.apparent_temperature
                    ),
                    intent: "clothing".to_string(),
                    data_source: bundle_source.clone(),
                });
            }
        } else if cur.temperature_2m <= 0.0 || cur.apparent_temperature <= 0.0 {
            has_hazard = true;
            insights.push(ProactiveInsight {
                id: format!("temp-freezing-cur-{}", city.id),
                severity: "advisory".to_string(),
                title: format!("当前低温冰冻提示（{:.1}°C）", cur.temperature_2m),
                body: format!(
                    "{} 当前实测气温 {:.1}°C、体感 {:.1}°C，已达冰点以下，外出请注意厚重保暖与防滑。",
                    city_name, cur.temperature_2m, cur.apparent_temperature
                ),
                suggested_prompt: format!(
                    "{} 当前气温 {:.1}°C、体感 {:.1}°C，请给出防寒保暖穿衣建议。",
                    city_name, cur.temperature_2m, cur.apparent_temperature
                ),
                intent: "clothing".to_string(),
                data_source: bundle_source.clone(),
            });
        } else if cur.temperature_2m >= 33.0 || cur.apparent_temperature >= 33.0 {
            has_hazard = true;
            insights.push(ProactiveInsight {
                id: format!("temp-heat-cur-{}", city.id),
                severity: "advisory".to_string(),
                title: format!("当前高温防暑提示（{:.1}°C）", cur.temperature_2m),
                body: format!(
                    "{} 当前实测气温 {:.1}°C、体感 {:.1}°C，请注意防暑降温、减少正午户外劳作并及时补水。",
                    city_name, cur.temperature_2m, cur.apparent_temperature
                ),
                suggested_prompt: format!(
                    "{} 当前气温 {:.1}°C、体感 {:.1}°C，请给出防暑降温与出行建议。",
                    city_name, cur.temperature_2m, cur.apparent_temperature
                ),
                intent: "clothing".to_string(),
                data_source: bundle_source.clone(),
            });
        }

        // 2c. Poor AQI (> 100)
        if let Some(aq) = b.air_quality.as_ref() {
            let us_aqi = aq.us_aqi.filter(|v| v.is_finite());
            let eu_aqi = aq.european_aqi.filter(|v| v.is_finite());
            let pm25 = aq.pm2_5.filter(|v| v.is_finite());
            let worst_aqi = match (us_aqi, eu_aqi) {
                (Some(u), Some(e)) => Some(u.max(e)),
                (Some(u), None) => Some(u),
                (None, Some(e)) => Some(e),
                (None, None) => None,
            };

            if let Some(max_aqi) = worst_aqi.filter(|&v| v > 100.0) {
                has_hazard = true;
                let severity = if max_aqi > 150.0 {
                    "warning"
                } else {
                    "advisory"
                };
                let mut metrics = Vec::new();
                if let Some(u) = us_aqi {
                    metrics.push(format!("US AQI {:.0}", u));
                }
                if let Some(e) = eu_aqi {
                    metrics.push(format!("EU AQI {:.0}", e));
                }
                if let Some(p) = pm25 {
                    metrics.push(format!("PM2.5 {:.1} µg/m³", p));
                }
                let aqi_source = if aq.data_source.trim().is_empty() {
                    "open_meteo_air_quality".to_string()
                } else {
                    aq.data_source.clone()
                };

                insights.push(ProactiveInsight {
                    id: format!("aqi-{}", city.id),
                    severity: severity.to_string(),
                    title: format!("空气质量防护提醒（AQI {:.0}）", max_aqi),
                    body: format!(
                        "{} 当前监测 {}，空气污染偏重。建议减少高强度户外运动，儿童、老人及呼吸道敏感人群外出佩戴防护口罩并关闭迎风门窗。",
                        city_name,
                        metrics.join("、")
                    ),
                    suggested_prompt: format!(
                        "{} 当前 {}，户外运动与居家空气防护应注意什么？",
                        city_name,
                        metrics.join("、")
                    ),
                    intent: "exercise".to_string(),
                    data_source: aqi_source,
                });
            }
        }

        // 2d. High UV (>= 6)
        if let Some(uv) = resolve_current_uv(b).filter(|&v| v.is_finite() && v >= 6.0) {
            has_hazard = true;
            insights.push(ProactiveInsight {
                id: format!("uv-{}", city.id),
                severity: "advisory".to_string(),
                title: format!("强紫外线防护提醒（UV {:.1}）", uv),
                body: format!(
                    "{} 紫外线指数达到 {:.1}（{}），建议 10:00~16:00 减少直接暴晒，外出涂抹广谱防晒霜并佩戴遮阳帽与太阳镜。",
                    city_name,
                    uv,
                    uv_level_label(uv)
                ),
                suggested_prompt: format!(
                    "{} 当前紫外线指数为 {:.1}，请给出户外防晒措施与适宜活动时段建议。",
                    city_name, uv
                ),
                intent: "exercise".to_string(),
                data_source: bundle_source,
            });
        }
    }

    // 3. High/medium-risk calendar events today
    let mut risky_events: Vec<(&CalendarEventItem, bool)> = today_events
        .iter()
        .filter_map(|ev| {
            let link = ev.weather_link.as_ref()?;
            let level = link.risk_level.trim().to_ascii_lowercase();
            if level == "high" {
                Some((ev, true))
            } else if level == "medium" {
                Some((ev, false))
            } else {
                None
            }
        })
        .collect();
    risky_events.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.start_at.cmp(&b.0.start_at)));

    for (event, is_high) in risky_events.into_iter().take(3) {
        has_hazard = true;
        let link = event.weather_link.as_ref().expect("filtered above");
        let start_label = short_hour_label(&event.start_at);
        let mut details = Vec::new();
        if let Some(t) = link.temp_expected.filter(|v| v.is_finite()) {
            details.push(format!("预计气温 {:.1}°C", t));
        }
        if let Some(p) = link.precip_probability.filter(|v| v.is_finite()) {
            details.push(format!("降水概率 {:.0}%", p));
        }
        if let Some(w) = link.wind_speed.filter(|v| v.is_finite()) {
            details.push(format!("风速 {:.1} km/h", w));
        }
        let location_clause = event
            .location
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|loc| format!("（地点：{}）", loc))
            .unwrap_or_default();
        let metrics_clause = if details.is_empty() {
            String::new()
        } else {
            format!("（{}）", details.join("，"))
        };
        let risk_zh = if is_high { "高风险" } else { "中等风险" };

        let link_source = if link.data_source.trim().is_empty() {
            "calendar_weather_link".to_string()
        } else {
            link.data_source.clone()
        };

        insights.push(ProactiveInsight {
            id: format!("calendar-event-{}", event.id),
            severity: if is_high {
                "warning".to_string()
            } else {
                "advisory".to_string()
            },
            title: format!("日程天气{}：{}", risk_zh, event.title),
            body: format!(
                "今日日程「{}」{} 将于 {} 开始，天气关联评估为{}：{}{}",
                event.title, location_clause, start_label, risk_zh, link.summary, metrics_clause
            ),
            suggested_prompt: format!(
                "我今天 {} 有日程「{}」{}，天气评估为{}（{}），请给出行前准备与应急备选方案。",
                start_label, event.title, location_clause, risk_zh, link.summary
            ),
            intent: "commute".to_string(),
            data_source: link_source,
        });
    }

    // 4. Low lifestyle score (< 50)
    let mut low_lifestyle: Vec<&LifestyleRecommendation> =
        lifestyle.iter().filter(|rec| rec.score < 50).collect();
    low_lifestyle.sort_by_key(|rec| rec.score);

    if let Some(worst) = low_lifestyle.first().copied() {
        has_hazard = true;
        let worst_label = lifestyle_category_label(&worst.category);
        let extra_clause = if low_lifestyle.len() > 1 {
            let others: Vec<String> = low_lifestyle
                .iter()
                .skip(1)
                .map(|r| format!("{}（{}/100）", lifestyle_category_label(&r.category), r.score))
                .collect();
            format!("；同时需留意的还有：{}", others.join("、"))
        } else {
            String::new()
        };

        let source = if worst.data_source.trim().is_empty() {
            "lifestyle_rule_engine".to_string()
        } else {
            worst.data_source.clone()
        };

        insights.push(ProactiveInsight {
            id: format!("lifestyle-low-{}-{}", city.id, worst.category),
            severity: "advisory".to_string(),
            title: format!("生活指数偏低：{}仅 {}/100", worst_label, worst.score),
            body: format!(
                "{}{}当前评级为「{}」（{}/100）：{}{}。",
                city_name, worst_label, worst.level, worst.score, worst.summary, extra_clause
            ),
            suggested_prompt: format!(
                "{} 当前{}评分较低（{}/100），请结合实况说明主要不利因素并给出替代建议。",
                city_name, worst_label, worst.score
            ),
            intent: lifestyle_category_to_intent(&worst.category).to_string(),
            data_source: source,
        });
    }

    // 5. Missing weather bundle safe notice OR pleasant clear weather info card
    match bundle {
        None => {
            insights.push(ProactiveInsight {
                id: format!("missing-weather-{}", city.id),
                severity: "info".to_string(),
                title: format!("尚未加载 {} 实时天气数据", city_name),
                body: format!(
                    "当前本地尚无 {} 的实时天气缓存，AI 副驾驶无法基于未获取的气象数值生成降雨或温差提醒。请先点击刷新获取最新实况。",
                    city_name
                ),
                suggested_prompt: format!("请总结 {} 目前可用的气象与日程信息。", city_name),
                intent: "summary".to_string(),
                data_source: "ai_copilot".to_string(),
            });
        }
        Some(b) if !has_hazard => {
            let cur = &b.current;
            let today = b.daily.first();
            let golden_clause = format_golden_hour_hint(
                today.and_then(|d| d.sunrise.as_deref()),
                today.and_then(|d| d.sunset.as_deref()),
            );
            let bundle_source = if b.data_source.trim().is_empty() {
                "open_meteo_forecast".to_string()
            } else {
                b.data_source.clone()
            };

            insights.push(ProactiveInsight {
                id: format!("pleasant-{}", city.id),
                severity: "info".to_string(),
                title: format!("{} 天气宜人，适合户外与黄金时段拍摄", city_name),
                body: format!(
                    "当前{}，气温 {:.1}°C（体感 {:.1}°C），相对湿度 {:.0}%，风速 {:.1} km/h，无明显气象风险。{}适合安排户外散步、运动或摄影创作。",
                    wmo_weather_description(cur.weather_code),
                    cur.temperature_2m,
                    cur.apparent_temperature,
                    cur.relative_humidity_2m,
                    cur.wind_speed_10m,
                    golden_clause
                ),
                suggested_prompt: format!(
                    "{} 今天天气舒适宜人，请推荐最佳户外活动与摄影黄金时段安排。",
                    city_name
                ),
                intent: "summary".to_string(),
                data_source: bundle_source,
            });
        }
        Some(_) => {}
    }

    // Sort by severity priority: warning -> advisory -> info (stable within same tier)
    insights.sort_by_key(|item| insight_severity_rank(&item.severity));
    insights
}

/// Builds the complete AI Copilot Workspace briefing for a city, reporting the active execution
/// mode (`"ai_api"` vs `"local_rule_engine"`) based on whether a real API key is stored in the
/// system credential manager.
pub fn build_copilot_briefing(
    city: &City,
    bundle: Option<&WeatherBundle>,
    alerts: &[WeatherAlert],
    today_events: &[CalendarEventItem],
    lifestyle: &[LifestyleRecommendation],
    recent_logs: Vec<AiActionLog>,
) -> CopilotBriefing {
    let has_api_key = secrets::has_ai_api_key();
    build_copilot_briefing_with_key_status(
        city,
        bundle,
        alerts,
        today_events,
        lifestyle,
        recent_logs,
        has_api_key,
    )
}

fn build_copilot_briefing_with_key_status(
    city: &City,
    bundle: Option<&WeatherBundle>,
    alerts: &[WeatherAlert],
    today_events: &[CalendarEventItem],
    lifestyle: &[LifestyleRecommendation],
    recent_logs: Vec<AiActionLog>,
    has_api_key: bool,
) -> CopilotBriefing {
    let city_name = city_display_name(city);
    let (mode, mode_label) = if has_api_key {
        (
            COPILOT_MODE_AI_API.to_string(),
            "AI 模型协同模式".to_string(),
        )
    } else {
        (
            COPILOT_MODE_LOCAL.to_string(),
            "本地规则引擎模式".to_string(),
        )
    };

    let proactive_insights =
        generate_proactive_insights(city, bundle, alerts, today_events, lifestyle);
    let headline = build_briefing_headline(&city_name, bundle, alerts, &proactive_insights);

    CopilotBriefing {
        city_id: city.id,
        city_name,
        mode,
        mode_label,
        headline,
        proactive_insights,
        recent_logs,
        generated_at: Utc::now().to_rfc3339(),
    }
}

fn build_briefing_headline(
    city_name: &str,
    bundle: Option<&WeatherBundle>,
    alerts: &[WeatherAlert],
    insights: &[ProactiveInsight],
) -> String {
    let active_alert_count = alerts
        .iter()
        .filter(|a| is_active_alert_status(&a.status))
        .count();
    let warning_count = insights.iter().filter(|i| i.severity == "warning").count();
    let advisory_count = insights.iter().filter(|i| i.severity == "advisory").count();

    match bundle {
        Some(b) => {
            let cur = &b.current;
            let status_prefix = format!(
                "{}当前{} {:.1}°C（体感 {:.1}°C）",
                city_name,
                wmo_weather_description(cur.weather_code),
                cur.temperature_2m,
                cur.apparent_temperature
            );
            if active_alert_count > 0 {
                format!(
                    "{}，存在 {} 条生效气象预警，请优先查看高危提醒。",
                    status_prefix, active_alert_count
                )
            } else if warning_count > 0 || advisory_count > 0 {
                let first_title = insights
                    .first()
                    .map(|i| i.title.as_str())
                    .unwrap_or("气象关注事项");
                format!(
                    "{}，共发现 {} 项需关注事项（首要：{}）。",
                    status_prefix,
                    warning_count + advisory_count,
                    first_title
                )
            } else {
                format!("{}，整体气象条件舒适平稳，暂无异常风险。", status_prefix)
            }
        }
        None => {
            if active_alert_count > 0 {
                format!(
                    "{} 存在 {} 条生效气象预警，实时气象实况待刷新。",
                    city_name, active_alert_count
                )
            } else if warning_count > 0 || advisory_count > 0 {
                format!(
                    "{} 实时天气待刷新，但已检出 {} 项日程或指数提醒。",
                    city_name,
                    warning_count + advisory_count
                )
            } else {
                format!("{} 尚未加载实时天气数据，刷新后将自动生成主动气象洞察。", city_name)
            }
        }
    }
}

// ============================================================================
// Grounded Helper Utilities
// ============================================================================

fn city_display_name(city: &City) -> String {
    city.local_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(city.name.as_str())
        .to_string()
}

fn is_active_alert_status(status: &str) -> bool {
    let s = status.trim();
    s.is_empty() || s.eq_ignore_ascii_case("active")
}

fn alert_severity_rank(severity: &str) -> u8 {
    match severity.trim().to_ascii_lowercase().as_str() {
        "extreme" => 0,
        "severe" => 1,
        "moderate" => 2,
        "minor" => 3,
        _ => 4,
    }
}

fn insight_severity_rank(severity: &str) -> u8 {
    match severity {
        "warning" => 0,
        "advisory" => 1,
        _ => 2,
    }
}

fn lifestyle_category_label(category: &str) -> &'static str {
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

fn lifestyle_category_to_intent(category: &str) -> &'static str {
    match category {
        "clothing" => "clothing",
        "exercise" => "exercise",
        "commute" => "commute",
        "laundry" => "laundry",
        "photography" | "outdoor" => "summary",
        _ => "summary",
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

fn is_rain_or_storm_code(code: i32) -> bool {
    matches!(code, 51..=67 | 80..=82 | 95..=99)
}

fn is_snow_code(code: i32) -> bool {
    matches!(code, 71..=77 | 85..=86)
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

fn format_golden_hour_hint(sunrise: Option<&str>, sunset: Option<&str>) -> String {
    let mut parts = Vec::new();
    if let Some(sr) = sunrise {
        if let Some(dt) = parse_naive_timestamp(sr) {
            let end = dt + Duration::minutes(60);
            parts.push(format!(
                "晨间黄金时段 {}-{}",
                dt.format("%H:%M"),
                end.format("%H:%M")
            ));
        }
    }
    if let Some(ss) = sunset {
        if let Some(dt) = parse_naive_timestamp(ss) {
            let start = dt - Duration::minutes(60);
            parts.push(format!(
                "傍晚黄金时段 {}-{}",
                start.format("%H:%M"),
                dt.format("%H:%M")
            ));
        }
    }
    if parts.is_empty() {
        String::new()
    } else {
        format!("今日{}，", parts.join("、"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        AirQualityData, CalendarWeatherLink, CurrentWeather, DailyForecastPoint, WeatherEvidence,
    };

    fn sample_city() -> City {
        City {
            id: 7,
            name: "Shanghai".to_string(),
            local_name: Some("上海".to_string()),
            country: "China".to_string(),
            country_code: "CN".to_string(),
            admin1: "Shanghai".to_string(),
            latitude: 31.2304,
            longitude: 121.4737,
            timezone: "Asia/Shanghai".to_string(),
            is_default: true,
            sort_order: 0,
            is_auto_located: false,
            created_at: "2026-05-01T00:00:00Z".to_string(),
            updated_at: "2026-05-01T00:00:00Z".to_string(),
        }
    }

    fn pleasant_bundle(city: &City) -> WeatherBundle {
        WeatherBundle {
            city: city.clone(),
            timezone: "Asia/Shanghai".to_string(),
            utc_offset_seconds: 28800,
            current: CurrentWeather {
                time: "2026-05-10T09:00".to_string(),
                temperature_2m: 21.0,
                apparent_temperature: 20.5,
                relative_humidity_2m: 50.0,
                precipitation: 0.0,
                rain: 0.0,
                showers: 0.0,
                snowfall: 0.0,
                weather_code: 1,
                cloud_cover: 25.0,
                pressure_msl: 1015.0,
                wind_speed_10m: 10.0,
                wind_direction_10m: 90.0,
                wind_gusts_10m: 15.0,
                visibility: Some(16000.0),
                uv_index: Some(4.2),
                is_day: true,
            },
            hourly: vec![HourlyForecastPoint {
                time: "2026-05-10T11:00".to_string(),
                temperature_2m: 22.0,
                apparent_temperature: Some(21.5),
                precipitation_probability: Some(10.0),
                precipitation: Some(0.0),
                weather_code: 1,
                wind_speed_10m: Some(10.0),
                wind_direction_10m: Some(90.0),
                relative_humidity_2m: Some(48.0),
                uv_index: Some(4.5),
                visibility: Some(16000.0),
                is_day: true,
            }],
            daily: vec![DailyForecastPoint {
                date: "2026-05-10".to_string(),
                weather_code: 1,
                temperature_2m_max: 24.0,
                temperature_2m_min: 17.0,
                sunrise: Some("2026-05-10T05:02".to_string()),
                sunset: Some("2026-05-10T18:40".to_string()),
                uv_index_max: Some(4.8),
                precipitation_sum: Some(0.0),
                precipitation_probability_max: Some(10.0),
                wind_speed_10m_max: Some(15.0),
                wind_direction_10m_dominant: Some(90.0),
            }],
            air_quality: Some(AirQualityData {
                time: "2026-05-10T09:00".to_string(),
                european_aqi: Some(22.0),
                us_aqi: Some(38.0),
                pm2_5: Some(10.0),
                pm10: Some(18.0),
                carbon_monoxide: None,
                nitrogen_dioxide: None,
                ozone: None,
                uv_index: Some(4.2),
                data_source: "open_meteo_air_quality".to_string(),
            }),
            data_source: "open_meteo_forecast".to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: "2026-05-10T09:01:00Z".to_string(),
            warning_message: None,
        }
    }

    fn sample_alert(city_id: i64, status: &str) -> WeatherAlert {
        WeatherAlert {
            id: 1,
            alert_uid: "nws-storm-001".to_string(),
            city_id,
            provider: "nws".to_string(),
            severity: "Severe".to_string(),
            urgency: "Immediate".to_string(),
            certainty: "Observed".to_string(),
            event: "雷暴大风黄色预警".to_string(),
            headline: "未来3小时将出现强雷暴及9级以上阵风".to_string(),
            description: "局地伴有短时强降水".to_string(),
            instruction: Some("立即进入坚固室内避险".to_string()),
            area_desc: "中心城区".to_string(),
            effective_at: Some("2026-05-10T09:00:00Z".to_string()),
            onset_at: None,
            expires_at: None,
            ends_at: None,
            source_url: None,
            status: status.to_string(),
            notified_at: None,
            fetched_at: "2026-05-10T09:01:00Z".to_string(),
        }
    }

    fn sample_calendar_event(id: i64, title: &str, risk_level: &str) -> CalendarEventItem {
        CalendarEventItem {
            id,
            source_id: 1,
            source_name: "本地日历".to_string(),
            provider: "local".to_string(),
            external_uid: format!("evt-{id}"),
            title: title.to_string(),
            description: None,
            location: Some("世纪公园".to_string()),
            start_at: "2026-05-10T15:00:00".to_string(),
            end_at: "2026-05-10T17:00:00".to_string(),
            timezone: "Asia/Shanghai".to_string(),
            all_day: false,
            city_id: Some(7),
            weather_link: Some(CalendarWeatherLink {
                event_id: id,
                city_id: Some(7),
                risk_level: risk_level.to_string(),
                summary: "活动时段预计出现中雨伴阵风".to_string(),
                temp_expected: Some(19.5),
                precip_probability: Some(75.0),
                wind_speed: Some(28.0),
                weather_code: Some(63),
                data_source: "open_meteo_forecast".to_string(),
                evaluated_at: "2026-05-10T09:01:00Z".to_string(),
            }),
            data_source: "calendar_service".to_string(),
        }
    }

    #[test]
    fn generates_warning_for_active_alerts_and_ignores_resolved() {
        let city = sample_city();
        let bundle = pleasant_bundle(&city);
        let alerts = vec![
            sample_alert(city.id, "active"),
            WeatherAlert {
                alert_uid: "old-resolved".to_string(),
                ..sample_alert(city.id, "resolved")
            },
        ];

        let insights = generate_proactive_insights(&city, Some(&bundle), &alerts, &[], &[]);
        let alert_cards: Vec<_> = insights
            .iter()
            .filter(|i| i.id.starts_with("alert-"))
            .collect();
        assert_eq!(alert_cards.len(), 1);
        assert_eq!(alert_cards[0].severity, "warning");
        assert!(alert_cards[0].title.contains("雷暴大风黄色预警"));
        assert!(alert_cards[0].body.contains("未来3小时将出现强雷暴"));
        assert!(alert_cards[0].body.contains("立即进入坚固室内避险"));
    }

    #[test]
    fn generates_rain_temp_swing_aqi_uv_and_low_lifestyle_insights() {
        let city = sample_city();
        let mut bundle = pleasant_bundle(&city);
        bundle.hourly.push(HourlyForecastPoint {
            time: "2026-05-10T15:00".to_string(),
            temperature_2m: 23.0,
            apparent_temperature: Some(23.5),
            precipitation_probability: Some(78.0),
            precipitation: Some(4.6),
            weather_code: 63,
            wind_speed_10m: Some(18.0),
            wind_direction_10m: Some(100.0),
            relative_humidity_2m: Some(82.0),
            uv_index: Some(7.4),
            visibility: Some(6000.0),
            is_day: true,
        });
        bundle.daily[0].temperature_2m_min = 10.2;
        bundle.daily[0].temperature_2m_max = 24.8; // 14.6°C swing
        bundle.current.uv_index = Some(7.4);
        bundle.air_quality.as_mut().unwrap().us_aqi = Some(136.0);
        bundle.air_quality.as_mut().unwrap().pm2_5 = Some(52.4);

        let low_rec = LifestyleRecommendation {
            id: 0,
            city_id: city.id,
            category: "laundry".to_string(),
            score: 32,
            level: "不建议".to_string(),
            title: "洗晒指数 · 不建议".to_string(),
            summary: "未来降水概率高且湿度大".to_string(),
            tips: vec!["建议室内烘干".to_string()],
            ai_explanation: None,
            evidence: vec![WeatherEvidence {
                metric: "湿度".to_string(),
                value: "82%".to_string(),
                impact: "不易晾干".to_string(),
            }],
            data_source: "lifestyle_rule_engine".to_string(),
            computed_at: "2026-05-10T09:01:00Z".to_string(),
        };

        let insights =
            generate_proactive_insights(&city, Some(&bundle), &[], &[], &[low_rec]);

        let rain = insights.iter().find(|i| i.id.starts_with("rain-12h-")).unwrap();
        assert_eq!(rain.severity, "advisory");
        assert!(rain.body.contains("05-10 15:00"));
        assert!(rain.body.contains("78%"));

        let swing = insights.iter().find(|i| i.id.starts_with("temp-swing-")).unwrap();
        assert_eq!(swing.severity, "advisory");
        assert!(swing.body.contains("10.2°C"));
        assert!(swing.body.contains("24.8°C"));

        let aqi = insights.iter().find(|i| i.id.starts_with("aqi-")).unwrap();
        assert!(aqi.body.contains("136"));
        assert!(aqi.body.contains("52.4"));

        let uv = insights.iter().find(|i| i.id.starts_with("uv-")).unwrap();
        assert!(uv.body.contains("7.4"));

        let low = insights
            .iter()
            .find(|i| i.id.starts_with("lifestyle-low-"))
            .unwrap();
        assert!(low.title.contains("洗晒指数"));
        assert!(low.title.contains("32/100"));
    }

    #[test]
    fn generates_calendar_risk_insights_for_high_and_medium_events() {
        let city = sample_city();
        let bundle = pleasant_bundle(&city);
        let events = vec![
            sample_calendar_event(10, "户外团建露营", "high"),
            sample_calendar_event(11, "傍晚客户拜访", "medium"),
            sample_calendar_event(12, "室内周会", "low"),
        ];

        let insights = generate_proactive_insights(&city, Some(&bundle), &[], &events, &[]);
        let cal_insights: Vec<_> = insights
            .iter()
            .filter(|i| i.id.starts_with("calendar-event-"))
            .collect();
        assert_eq!(cal_insights.len(), 2);
        assert_eq!(cal_insights[0].severity, "warning");
        assert!(cal_insights[0].title.contains("户外团建露营"));
        assert_eq!(cal_insights[1].severity, "advisory");
        assert!(cal_insights[1].title.contains("傍晚客户拜访"));
    }

    #[test]
    fn generates_pleasant_golden_hour_info_when_no_hazards() {
        let city = sample_city();
        let bundle = pleasant_bundle(&city);
        let insights = generate_proactive_insights(&city, Some(&bundle), &[], &[], &[]);

        assert_eq!(insights.len(), 1);
        assert_eq!(insights[0].severity, "info");
        assert!(insights[0].id.starts_with("pleasant-"));
        assert!(insights[0].body.contains("05:02-06:02"));
        assert!(insights[0].body.contains("17:40-18:40"));
    }

    #[test]
    fn safely_handles_missing_weather_bundle_without_fabricating_metrics() {
        let city = sample_city();
        let events = vec![sample_calendar_event(20, "机场接机", "high")];
        let alerts = vec![sample_alert(city.id, "active")];

        let insights = generate_proactive_insights(&city, None, &alerts, &events, &[]);
        assert!(insights.iter().any(|i| i.id.starts_with("alert-")));
        assert!(insights.iter().any(|i| i.id.starts_with("calendar-event-")));
        let missing = insights
            .iter()
            .find(|i| i.id.starts_with("missing-weather-"))
            .expect("must include safe missing-weather notice");
        assert_eq!(missing.severity, "info");
        assert!(missing.body.contains("刷新"));
        assert!(!insights.iter().any(|i| i.id.starts_with("pleasant-")));

        let briefing_local = build_copilot_briefing_with_key_status(
            &city,
            None,
            &alerts,
            &events,
            &[],
            vec![],
            false,
        );
        assert_eq!(briefing_local.mode, COPILOT_MODE_LOCAL);
        assert_eq!(briefing_local.mode_label, "本地规则引擎模式");
        assert_eq!(briefing_local.city_id, city.id);
        assert_eq!(briefing_local.city_name, "上海");
        assert!(!briefing_local.generated_at.is_empty());

        let briefing_ai = build_copilot_briefing_with_key_status(
            &city,
            Some(&pleasant_bundle(&city)),
            &[],
            &[],
            &[],
            vec![],
            true,
        );
        assert_eq!(briefing_ai.mode, COPILOT_MODE_AI_API);
        assert_eq!(briefing_ai.mode_label, "AI 模型协同模式");
        assert!(briefing_ai.headline.contains("21.0°C"));
    }
}
