use std::cmp::Ordering;
use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::models::{
    City, DailyForecastPoint, HistoricalWeatherDay, HourlyForecastPoint, LocalWeatherRecord,
    WeatherAlert, WeatherBundle,
};

pub const LOCAL_RULE_ENGINE_BADGE: &str =
    "【本地规则引擎模式】基于当前真实天气数据生成（未调用外部 AI 模型）。";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherContextSnapshot {
    pub primary_city: City,
    pub weather: Option<WeatherBundle>,
    pub active_alerts: Vec<WeatherAlert>,
    pub comparison_cities: Vec<WeatherBundle>,
    pub historical_days: Vec<HistoricalWeatherDay>,
    pub local_records: Vec<LocalWeatherRecord>,
    pub temperature_unit: String,
    pub wind_speed_unit: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuleIntent {
    Summary,
    Clothing,
    Commute,
    Exercise,
    Laundry,
    RainRisk,
    Compare,
    Travel,
    History,
}

impl RuleIntent {
    pub fn title(self) -> &'static str {
        match self {
            RuleIntent::Summary => "今日天气总结",
            RuleIntent::Clothing => "穿衣建议",
            RuleIntent::Commute => "出行建议",
            RuleIntent::Exercise => "户外运动建议",
            RuleIntent::Laundry => "洗晒建议",
            RuleIntent::RainRisk => "降雨风险分析",
            RuleIntent::Compare => "多城市天气比较",
            RuleIntent::Travel => "旅行天气规划",
            RuleIntent::History => "历史天气查询",
        }
    }
}

/// Detects the user's weather intent from an explicit intent string or Chinese/English keywords.
pub fn detect_intent(prompt: &str, explicit_intent: Option<&str>) -> RuleIntent {
    if let Some(raw) = explicit_intent {
        match raw.trim().to_ascii_lowercase().as_str() {
            "summary" | "today" | "today_summary" | "overview" => return RuleIntent::Summary,
            "clothing" | "outfit" | "wear" | "dress" => return RuleIntent::Clothing,
            "commute" | "traffic" | "go_out" | "outing" => return RuleIntent::Commute,
            "exercise" | "sport" | "sports" | "workout" | "run" | "running" | "outdoor" => {
                return RuleIntent::Exercise
            }
            "laundry" | "dry" | "drying" | "wash" => return RuleIntent::Laundry,
            "rain_risk" | "rain" | "precipitation" | "umbrella" => return RuleIntent::RainRisk,
            "compare" | "comparison" | "multi_city" => return RuleIntent::Compare,
            "travel" | "trip" | "vacation" | "packing" => return RuleIntent::Travel,
            "history" | "historical" | "past" | "archive" => return RuleIntent::History,
            _ => {}
        }
    }

    let normalized = prompt.trim().to_lowercase();

    const COMPARE_KEYWORDS: &[&str] = &[
        "对比",
        "比较",
        "多城市",
        "哪个城市",
        "哪座城市",
        "两地",
        "几个城市",
        "compare",
        "comparison",
        "versus",
        " vs ",
        "multi-city",
        "cities",
    ];
    if contains_any(&normalized, COMPARE_KEYWORDS) {
        return RuleIntent::Compare;
    }

    const HISTORY_KEYWORDS: &[&str] = &[
        "历史",
        "过去",
        "上周",
        "上个月",
        "去年",
        "以往",
        "曾经",
        "同期",
        "前几天",
        "昨天",
        "观测记录",
        "本地记录",
        "再分析",
        "history",
        "historical",
        "past",
        "archive",
        "reanalysis",
        "yesterday",
        "last week",
        "last month",
    ];
    if contains_any(&normalized, HISTORY_KEYWORDS) {
        return RuleIntent::History;
    }

    const TRAVEL_KEYWORDS: &[&str] = &[
        "旅行",
        "旅游",
        "出差",
        "度假",
        "打包",
        "行李",
        "行程",
        "未来7天",
        "未来七天",
        "七天",
        "7天",
        "去玩",
        "travel",
        "trip",
        "vacation",
        "pack",
        "packing",
        "itinerary",
        "7-day",
        "7 day",
    ];
    if contains_any(&normalized, TRAVEL_KEYWORDS) {
        return RuleIntent::Travel;
    }

    const LAUNDRY_KEYWORDS: &[&str] = &[
        "洗晒",
        "晾晒",
        "晒衣服",
        "洗衣服",
        "晒被子",
        "晾衣服",
        "干得快",
        "能晒",
        "适合洗",
        "洗车",
        "laundry",
        "dry clothes",
        "drying",
        "hang clothes",
        "wash clothes",
    ];
    if contains_any(&normalized, LAUNDRY_KEYWORDS) {
        return RuleIntent::Laundry;
    }

    const EXERCISE_KEYWORDS: &[&str] = &[
        "运动",
        "跑步",
        "晨跑",
        "夜跑",
        "锻炼",
        "健身",
        "骑行",
        "散步",
        "徒步",
        "爬山",
        "打球",
        "户外活动",
        "exercise",
        "workout",
        "run",
        "running",
        "jog",
        "cycling",
        "hiking",
        "outdoor sport",
        "sport",
    ];
    if contains_any(&normalized, EXERCISE_KEYWORDS) {
        return RuleIntent::Exercise;
    }

    const CLOTHING_KEYWORDS: &[&str] = &[
        "穿衣",
        "穿什么",
        "怎么穿",
        "穿搭",
        "外套",
        "羽绒服",
        "短袖",
        "长袖",
        "冷不冷",
        "热不热",
        "保暖",
        "加衣",
        "衣物",
        "clothing",
        "outfit",
        "wear",
        "dress",
        "jacket",
        "coat",
    ];
    if contains_any(&normalized, CLOTHING_KEYWORDS) {
        return RuleIntent::Clothing;
    }

    const RAIN_KEYWORDS: &[&str] = &[
        "降雨",
        "降水",
        "下雨",
        "雨风险",
        "会下吗",
        "有雨吗",
        "暴雨",
        "阵雨",
        "淋雨",
        "带伞",
        "雨伞",
        "rain",
        "rainfall",
        "precipitation",
        "umbrella",
        "shower",
        "storm",
    ];
    if contains_any(&normalized, RAIN_KEYWORDS) {
        return RuleIntent::RainRisk;
    }

    const COMMUTE_KEYWORDS: &[&str] = &[
        "出行",
        "通勤",
        "上班",
        "下班",
        "开车",
        "驾车",
        "骑车",
        "出门",
        "交通",
        "路况",
        "能见度",
        "commute",
        "traffic",
        "drive",
        "driving",
        "go out",
        "outing",
        "visibility",
    ];
    if contains_any(&normalized, COMMUTE_KEYWORDS) {
        return RuleIntent::Commute;
    }

    RuleIntent::Summary
}

/// Generates grounded, zero-hallucination local weather advice from `ctx`.
pub fn generate_local_advice(
    prompt: &str,
    intent: Option<&str>,
    ctx: &WeatherContextSnapshot,
) -> String {
    let detected = detect_intent(prompt, intent);
    let body = match detected {
        RuleIntent::Summary => build_summary(ctx),
        RuleIntent::Clothing => build_clothing(ctx),
        RuleIntent::Commute => build_commute(ctx),
        RuleIntent::Exercise => build_exercise(ctx),
        RuleIntent::Laundry => build_laundry(ctx),
        RuleIntent::RainRisk => build_rain_risk(ctx),
        RuleIntent::Compare => build_compare(ctx),
        RuleIntent::Travel => build_travel(ctx),
        RuleIntent::History => build_history(ctx),
    };

    format!("{LOCAL_RULE_ENGINE_BADGE}\n\n{body}")
}

fn missing_weather_response(city: &City, intent: RuleIntent) -> String {
    let name = city_display_name(city);
    format!(
        "### {} · {}\n\n当前尚未获取到 {} 的实时天气数据，无法生成基于实测数据的分析结果。\n\n建议操作：\n- 点击界面右上角“刷新”按钮重新拉取最新天气数据；\n- 如当前处于离线状态，请检查网络连接后再试。",
        intent.title(),
        name,
        name
    )
}

fn build_summary(ctx: &WeatherContextSnapshot) -> String {
    let Some(bundle) = ctx.weather.as_ref() else {
        return missing_weather_response(&ctx.primary_city, RuleIntent::Summary);
    };

    let city_name = city_display_name(&bundle.city);
    let cur = &bundle.current;
    let today = bundle.daily.first();

    let mut lines = Vec::new();
    lines.push(format!("### 今日天气总结 · {city_name}"));
    lines.push(String::new());
    lines.push(format!(
        "- **实时天气**：{}，当前气温 **{}**，体感温度 **{}**。",
        wmo_weather_description(cur.weather_code),
        format_temp(cur.temperature_2m, &ctx.temperature_unit),
        format_temp(cur.apparent_temperature, &ctx.temperature_unit)
    ));

    if let Some(day) = today {
        let mut day_line = format!(
            "- **今日气温区间**：最低 **{}** / 最高 **{}**（日温差 {}）",
            format_temp(day.temperature_2m_min, &ctx.temperature_unit),
            format_temp(day.temperature_2m_max, &ctx.temperature_unit),
            format_temp_diff(
                (day.temperature_2m_max - day.temperature_2m_min).abs(),
                &ctx.temperature_unit
            )
        );
        if let Some(prob) = day.precipitation_probability_max {
            day_line.push_str(&format!("，最高降水概率 **{:.0}%**", prob));
        }
        if let Some(sum) = day.precipitation_sum {
            day_line.push_str(&format!("，预计日总降水量 **{:.1} mm**", sum));
        }
        day_line.push('。');
        lines.push(day_line);
    }

    lines.push(format!(
        "- **湿度与云量**：相对湿度 **{:.0}%**，云量 **{:.0}%**，海平面气压 **{:.0} hPa**。",
        cur.relative_humidity_2m, cur.cloud_cover, cur.pressure_msl
    ));

    lines.push(format!(
        "- **风力风向**：{}，持续风速 **{}**，阵风 **{}**。",
        wind_direction_label(cur.wind_direction_10m),
        format_wind(cur.wind_speed_10m, &ctx.wind_speed_unit),
        format_wind(cur.wind_gusts_10m, &ctx.wind_speed_unit)
    ));

    if cur.precipitation > 0.0 || cur.rain > 0.0 || cur.snowfall > 0.0 {
        lines.push(format!(
            "- **当前降水**：总降水 **{:.1} mm**（降雨 {:.1} mm / 降雪 {:.1} cm）。",
            cur.precipitation, cur.rain, cur.snowfall
        ));
    }

    if let Some(vis) = cur.visibility {
        lines.push(format!("- **能见度**：{}。", format_visibility(vis)));
    }

    if let Some(uv) = resolve_current_uv(bundle) {
        lines.push(format!(
            "- **紫外线指数**：**{:.1}**（{}）。",
            uv,
            uv_level_label(uv)
        ));
    } else {
        lines.push("- **紫外线指数**：当前数据未提供紫外线读数。".to_string());
    }

    if let Some(aq) = bundle.air_quality.as_ref() {
        let mut aq_parts = Vec::new();
        if let Some(us_aqi) = aq.us_aqi {
            aq_parts.push(format!("US AQI {:.0}（{}）", us_aqi, us_aqi_level_label(us_aqi)));
        }
        if let Some(eu_aqi) = aq.european_aqi {
            aq_parts.push(format!(
                "EU AQI {:.0}（{}）",
                eu_aqi,
                eu_aqi_level_label(eu_aqi)
            ));
        }
        if let Some(pm25) = aq.pm2_5 {
            aq_parts.push(format!("PM2.5 {:.1} µg/m³", pm25));
        }
        if let Some(pm10) = aq.pm10 {
            aq_parts.push(format!("PM10 {:.1} µg/m³", pm10));
        }
        if aq_parts.is_empty() {
            lines.push("- **空气质量**：接口已返回但暂无有效污染物读数。".to_string());
        } else {
            lines.push(format!("- **空气质量**：{}。", aq_parts.join("，")));
        }
    } else {
        lines.push("- **空气质量**：当前暂无空气质量监测数据。".to_string());
    }

    append_alerts_section(&mut lines, &ctx.active_alerts);

    let freshness = if bundle.is_stale {
        format!(
            "\n> 数据来源：{}（更新时间：{}，当前显示为过期缓存数据，建议刷新）",
            bundle.data_source, bundle.fetched_at
        )
    } else if bundle.from_cache {
        format!(
            "\n> 数据来源：{}（本地缓存，更新时间：{}）",
            bundle.data_source, bundle.fetched_at
        )
    } else {
        format!(
            "\n> 数据来源：{}（实时更新于 {}）",
            bundle.data_source, bundle.fetched_at
        )
    };
    lines.push(freshness);

    lines.join("\n")
}

fn build_clothing(ctx: &WeatherContextSnapshot) -> String {
    let Some(bundle) = ctx.weather.as_ref() else {
        return missing_weather_response(&ctx.primary_city, RuleIntent::Clothing);
    };

    let city_name = city_display_name(&bundle.city);
    let cur = &bundle.current;
    let feels = cur.apparent_temperature;
    let today = bundle.daily.first();
    let next_12h = extract_upcoming_hours(bundle, 12);
    let max_rain_prob_12h = max_rain_probability(&next_12h);

    let (tier_label, core_outfit) = if feels <= -5.0 {
        (
            "极寒防风保暖",
            "加厚羽绒服 + 保暖内衣 + 厚毛衣/抓绒 + 加绒裤，务必佩戴围巾、手套和保暖帽。",
        )
    } else if feels <= 5.0 {
        (
            "寒冷保暖",
            "中长款羽绒服或厚棉服 + 毛衣/卫衣内搭 + 秋裤或防风长裤，注意颈部与足部保暖。",
        )
    } else if feels <= 12.0 {
        (
            "偏凉多层穿搭",
            "防风大衣、厚夹克或冲锋衣 + 针织衫/薄毛衣 + 长裤，室内外可灵活穿脱。",
        )
    } else if feels <= 18.0 {
        (
            "凉爽舒适",
            "风衣、牛仔外套或薄针织开衫 + 长袖T恤/衬衫 + 休闲长裤。",
        )
    } else if feels <= 24.0 {
        (
            "温和宜人",
            "长袖衬衫、薄卫衣，或短袖搭配一件轻薄防风/防晒开衫。",
        )
    } else if feels <= 29.0 {
        (
            "偏暖透气",
            "棉麻或纯棉短袖、轻薄透气长裤或裙装，选择浅色系更舒适。",
        )
    } else {
        (
            "炎热防晒",
            "轻薄速干短袖与短裤/透气长裙，尽量减少厚重衣物并做好防晒与降温补水。",
        )
    };

    let mut lines = Vec::new();
    lines.push(format!("### 穿衣建议 · {city_name}"));
    lines.push(String::new());
    lines.push(format!(
        "- **核心穿搭评级**：**{tier_label}**（当前实测气温 {}，体感温度 {}，天气：{}）。",
        format_temp(cur.temperature_2m, &ctx.temperature_unit),
        format_temp(feels, &ctx.temperature_unit),
        wmo_weather_description(cur.weather_code)
    ));
    lines.push(format!("- **推荐搭配**：{core_outfit}"));

    if let Some(day) = today {
        let spread = (day.temperature_2m_max - day.temperature_2m_min).abs();
        let spread_advice = if spread >= 12.0 {
            "昼夜温差显著，强烈建议采用“洋葱式”多层叠穿，早晚及时加衣。"
        } else if spread >= 8.0 {
            "早晚存在一定温差，建议随身携带一件易穿脱的外套。"
        } else {
            "全天气温波动相对平缓，按当前体感厚度穿着即可。"
        };
        lines.push(format!(
            "- **温差提示**：今日最低 {}、最高 {}，温差 {}。{}",
            format_temp(day.temperature_2m_min, &ctx.temperature_unit),
            format_temp(day.temperature_2m_max, &ctx.temperature_unit),
            format_temp_diff(spread, &ctx.temperature_unit),
            spread_advice
        ));
    }

    if cur.wind_speed_10m >= 25.0 || cur.wind_gusts_10m >= 40.0 {
        lines.push(format!(
            "- **防风提醒**：当前风速 {}（阵风 {}），风寒效应明显，外层优先选择致密防风面料（如冲锋衣、防风夹克）。",
            format_wind(cur.wind_speed_10m, &ctx.wind_speed_unit),
            format_wind(cur.wind_gusts_10m, &ctx.wind_speed_unit)
        ));
    } else {
        lines.push(format!(
            "- **风力情况**：当前风速 {}（阵风 {}），风力较为温和。",
            format_wind(cur.wind_speed_10m, &ctx.wind_speed_unit),
            format_wind(cur.wind_gusts_10m, &ctx.wind_speed_unit)
        ));
    }

    let wet_now = cur.precipitation > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code);
    if wet_now || max_rain_prob_12h.is_some_and(|p| p >= 40.0) {
        let prob_text = max_rain_prob_12h
            .map(|p| format!("未来12小时最高降水概率 {:.0}%", p))
            .unwrap_or_else(|| format!("当前降水量 {:.1} mm", cur.precipitation));
        lines.push(format!(
            "- **防水与鞋履**：{}，建议外穿防水/防泼水外套，搭配防滑耐湿鞋履，并随身携带雨具。",
            prob_text
        ));
    } else if let Some(p) = max_rain_prob_12h {
        lines.push(format!(
            "- **降水与鞋履**：未来12小时最高降水概率 {:.0}%，常规鞋履即可。",
            p
        ));
    }

    if let Some(uv) = resolve_current_uv(bundle) {
        if uv >= 6.0 {
            lines.push(format!(
                "- **防晒配饰**：紫外线指数 **{:.1}**（{}），户外建议佩戴太阳镜、遮阳帽或穿防晒衣。",
                uv,
                uv_level_label(uv)
            ));
        }
    }

    lines.join("\n")
}

fn build_commute(ctx: &WeatherContextSnapshot) -> String {
    let Some(bundle) = ctx.weather.as_ref() else {
        return missing_weather_response(&ctx.primary_city, RuleIntent::Commute);
    };

    let city_name = city_display_name(&bundle.city);
    let cur = &bundle.current;
    let next_12h = extract_upcoming_hours(bundle, 12);
    let max_prob = max_rain_probability(&next_12h);
    let total_precip_12h = sum_precipitation(&next_12h);

    let has_severe_alert = ctx
        .active_alerts
        .iter()
        .any(|a| matches!(a.severity.as_str(), "Extreme" | "Severe"));
    let has_any_alert = !ctx.active_alerts.is_empty();
    let low_visibility = cur.visibility.is_some_and(|v| v < 1000.0);
    let reduced_visibility = cur.visibility.is_some_and(|v| (1000.0..5000.0).contains(&v));
    let strong_wind = cur.wind_gusts_10m >= 50.0 || cur.wind_speed_10m >= 35.0;
    let moderate_wind = cur.wind_gusts_10m >= 35.0 || cur.wind_speed_10m >= 22.0;
    let heavy_precip = cur.precipitation >= 4.0
        || cur.snowfall > 0.0
        || is_snow_code(cur.weather_code)
        || matches!(cur.weather_code, 65 | 66 | 67 | 82 | 95 | 96 | 99);
    let any_precip_risk = cur.precipitation > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || max_prob.is_some_and(|p| p >= 40.0);

    let commute_rating = if has_severe_alert || low_visibility || strong_wind || heavy_precip {
        "谨慎出行（存在较明显气象安全风险）"
    } else if has_any_alert || reduced_visibility || moderate_wind || any_precip_risk {
        "注意防护（建议预留通勤缓冲时间）"
    } else {
        "总体适宜出行"
    };

    let mut lines = Vec::new();
    lines.push(format!("### 出行与通勤建议 · {city_name}"));
    lines.push(String::new());
    lines.push(format!("- **综合评估**：**{commute_rating}**。"));

    if !ctx.active_alerts.is_empty() {
        lines.push("- **生效气象预警（优先关注）**：".to_string());
        for alert in &ctx.active_alerts {
            let mut item = format!("  - [{}] {}：{}", alert.severity, alert.event, alert.headline);
            if let Some(inst) = alert
                .instruction
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                item.push_str(&format!("（防灾指引：{inst}）"));
            }
            lines.push(item);
        }
    } else {
        lines.push("- **气象预警**：当前无生效官方气象预警。".to_string());
    }

    let precip_detail = match (max_prob, total_precip_12h) {
        (Some(p), Some(mm)) => format!(
            "当前{}，实时降水 {:.1} mm（降雪 {:.1} cm）；未来12小时最高降水概率 **{:.0}%**，累计预计降水 **{:.1} mm**。",
            wmo_weather_description(cur.weather_code),
            cur.precipitation,
            cur.snowfall,
            p,
            mm
        ),
        (Some(p), None) => format!(
            "当前{}，实时降水 {:.1} mm；未来12小时最高降水概率 **{:.0}%**。",
            wmo_weather_description(cur.weather_code),
            cur.precipitation,
            p
        ),
        _ => format!(
            "当前{}，实时降水 {:.1} mm（降雨 {:.1} mm / 降雪 {:.1} cm）。",
            wmo_weather_description(cur.weather_code),
            cur.precipitation,
            cur.rain,
            cur.snowfall
        ),
    };
    lines.push(format!("- **降水与路面**：{precip_detail}"));

    let wind_note = if strong_wind {
        "阵风强劲，骑行与高车身车辆易受横风干扰，建议优先选择地铁/公交并避开高空坠物风险区。"
    } else if moderate_wind {
        "存在一定阵风，两轮骑行与打伞需留意侧风。"
    } else {
        "风力平稳，对步行、骑行与驾车影响较小。"
    };
    lines.push(format!(
        "- **风力与阵风**：持续风速 **{}**，阵风 **{}**（{}）。{}",
        format_wind(cur.wind_speed_10m, &ctx.wind_speed_unit),
        format_wind(cur.wind_gusts_10m, &ctx.wind_speed_unit),
        wind_direction_label(cur.wind_direction_10m),
        wind_note
    ));

    if let Some(vis) = cur.visibility {
        let vis_note = if vis < 1000.0 {
            "能见度很低，驾车请务必开启雾灯与近光灯、拉大车距并降低车速。"
        } else if vis < 5000.0 {
            "能见度一般，高速与郊区路段请保持谨慎车距。"
        } else {
            "能见度良好，行车视野清晰。"
        };
        lines.push(format!(
            "- **能见度**：**{}**。{}",
            format_visibility(vis),
            vis_note
        ));
    } else {
        lines.push("- **能见度**：当前数据源未返回能见度数值。".to_string());
    }

    let transport_tip = if heavy_precip || low_visibility || has_severe_alert {
        "建议优先乘坐轨道交通或室内接驳交通工具，减少不必要的长途驾车与户外骑行。"
    } else if any_precip_risk {
        "出门建议携带雨具，驾车注意湿滑路面制动距离延长，骑行穿戴雨衣并开启车灯。"
    } else {
        "步行、骑行、公交与自驾均较顺畅，注意常规交通安全即可。"
    };
    lines.push(format!("- **交通方式建议**：{transport_tip}"));

    lines.join("\n")
}

fn build_exercise(ctx: &WeatherContextSnapshot) -> String {
    let Some(bundle) = ctx.weather.as_ref() else {
        return missing_weather_response(&ctx.primary_city, RuleIntent::Exercise);
    };

    let city_name = city_display_name(&bundle.city);
    let cur = &bundle.current;
    let next_24h = extract_upcoming_hours(bundle, 24);

    let mut blockers: Vec<&str> = Vec::new();
    let mut cautions: Vec<&str> = Vec::new();

    if !ctx.active_alerts.is_empty() {
        blockers.push("当前存在生效气象预警");
    }

    let aqi_line = if let Some(aq) = bundle.air_quality.as_ref() {
        let us_aqi = aq.us_aqi;
        let eu_aqi = aq.european_aqi;
        let pm25 = aq.pm2_5;

        if us_aqi.is_some_and(|v| v > 150.0) || pm25.is_some_and(|v| v > 75.0) {
            blockers.push("空气污染较重");
        } else if us_aqi.is_some_and(|v| v > 100.0)
            || eu_aqi.is_some_and(|v| v > 60.0)
            || pm25.is_some_and(|v| v > 35.0)
        {
            cautions.push("空气质量一般，敏感人群需降低运动强度");
        }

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
            "暂无具体污染物数值。".to_string()
        } else {
            format!("{}。", parts.join("，"))
        }
    } else {
        "当前暂无空气质量监测数据，无法评估 PM2.5 / AQI 对呼吸系统的影响。".to_string()
    };

    let feels = cur.apparent_temperature;
    let temp_note = if feels < 0.0 {
        blockers.push("体感温度低于冰点");
        "体感严寒，容易引发肌肉僵硬和呼吸道刺激，建议转室内锻炼。"
    } else if feels < 8.0 {
        cautions.push("气温偏低");
        "气温偏凉，运动前请充分热身并做好防风保暖。"
    } else if feels <= 24.0 {
        "处于人体户外运动舒适温区，适合慢跑、骑行与球类活动。"
    } else if feels <= 30.0 {
        cautions.push("体感偏热");
        "体感偏热，注意控制心率与及时补充水分和电解质。"
    } else {
        blockers.push("高温热应激风险高");
        "体感炎热，户外高强度运动存在中暑风险，建议改室内或清晨/夜间进行。"
    };

    if cur.precipitation > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code)
    {
        blockers.push("当前有降水或恶劣天气");
    }
    if cur.wind_speed_10m >= 32.0 || cur.wind_gusts_10m >= 48.0 {
        cautions.push("风力较大");
    }
    let uv = resolve_current_uv(bundle);
    if uv.is_some_and(|v| v >= 8.0) {
        cautions.push("紫外线很强");
    } else if uv.is_some_and(|v| v >= 6.0) {
        cautions.push("紫外线偏强");
    }

    let verdict = if !blockers.is_empty() {
        format!("不建议当前户外高强度运动（原因：{}），推荐改为室内锻炼", blockers.join("、"))
    } else if !cautions.is_empty() {
        format!("可适度户外运动（注意：{}）", cautions.join("、"))
    } else {
        "非常适合户外运动".to_string()
    };

    let mut lines = Vec::new();
    lines.push(format!("### 户外运动建议 · {city_name}"));
    lines.push(String::new());
    lines.push(format!("- **综合建议**：**{verdict}**。"));
    lines.push(format!("- **空气质量**：{aqi_line}"));
    lines.push(format!(
        "- **体感温度**：当前气温 {}，体感 **{}**。{}",
        format_temp(cur.temperature_2m, &ctx.temperature_unit),
        format_temp(feels, &ctx.temperature_unit),
        temp_note
    ));

    if let Some(uv_val) = uv {
        lines.push(format!(
            "- **紫外线**：指数 **{:.1}**（{}）。",
            uv_val,
            uv_level_label(uv_val)
        ));
    }

    lines.push(format!(
        "- **风力与降水**：风速 **{}**（阵风 {}），当前天气 {}，实时降水 {:.1} mm。",
        format_wind(cur.wind_speed_10m, &ctx.wind_speed_unit),
        format_wind(cur.wind_gusts_10m, &ctx.wind_speed_unit),
        wmo_weather_description(cur.weather_code),
        cur.precipitation
    ));

    // Recommend best hourly windows strictly from real hourly[] points
    if next_24h.is_empty() {
        lines.push("- **推荐运动时段**：暂无逐小时预报数据，无法筛选最佳运动窗口。".to_string());
    } else {
        let mut scored: Vec<(&HourlyForecastPoint, f64)> = next_24h
            .iter()
            .map(|pt| (*pt, score_exercise_hour(pt)))
            .collect();
        scored.sort_by(|a, b| b.1.total_cmp(&a.1));

        let top_windows: Vec<&HourlyForecastPoint> = scored.into_iter().take(3).map(|(p, _)| p).collect();
        lines.push("- **未来24小时较佳户外时段（基于逐小时预报筛选）**：".to_string());
        for pt in top_windows {
            let mut details = vec![
                wmo_weather_description(pt.weather_code).to_string(),
                format!("气温 {}", format_temp(pt.temperature_2m, &ctx.temperature_unit)),
            ];
            if let Some(prob) = pt.precipitation_probability {
                details.push(format!("降水概率 {:.0}%", prob));
            }
            if let Some(wind) = pt.wind_speed_10m {
                details.push(format!("风速 {}", format_wind(wind, &ctx.wind_speed_unit)));
            }
            if let Some(u) = pt.uv_index {
                details.push(format!("UV {:.1}", u));
            }
            lines.push(format!(
                "  - **{}**：{}",
                short_hour_label(&pt.time),
                details.join("，")
            ));
        }
    }

    lines.join("\n")
}

fn score_exercise_hour(pt: &HourlyForecastPoint) -> f64 {
    let mut score = 100.0;
    let temp = pt.apparent_temperature.unwrap_or(pt.temperature_2m);
    // Ideal exercise temperature around 16-20°C
    let temp_penalty = if (12.0..=22.0).contains(&temp) {
        0.0
    } else if temp < 12.0 {
        (12.0 - temp) * 2.5
    } else {
        (temp - 22.0) * 3.0
    };
    score -= temp_penalty;

    if let Some(prob) = pt.precipitation_probability {
        score -= prob * 0.7;
    }
    if let Some(precip) = pt.precipitation {
        if precip > 0.0 {
            score -= 25.0 + precip * 10.0;
        }
    }
    if is_rain_or_storm_code(pt.weather_code) || is_snow_code(pt.weather_code) {
        score -= 35.0;
    }
    if let Some(wind) = pt.wind_speed_10m {
        if wind > 20.0 {
            score -= (wind - 20.0) * 1.2;
        }
    }
    if let Some(uv) = pt.uv_index {
        if uv > 6.0 {
            score -= (uv - 6.0) * 4.0;
        }
    }
    score
}

fn build_laundry(ctx: &WeatherContextSnapshot) -> String {
    let Some(bundle) = ctx.weather.as_ref() else {
        return missing_weather_response(&ctx.primary_city, RuleIntent::Laundry);
    };

    let city_name = city_display_name(&bundle.city);
    let cur = &bundle.current;
    let next_12h = extract_upcoming_hours(bundle, 12);
    let max_prob_12h = max_rain_probability(&next_12h);
    let total_precip_12h = sum_precipitation(&next_12h);
    let avg_humidity_12h = average_optional(next_12h.iter().filter_map(|p| p.relative_humidity_2m));
    let effective_humidity = avg_humidity_12h.unwrap_or(cur.relative_humidity_2m);
    let uv = resolve_current_uv(bundle);

    let raining_now = cur.precipitation > 0.0
        || is_rain_or_storm_code(cur.weather_code)
        || is_snow_code(cur.weather_code);
    let rain_likely = max_prob_12h.is_some_and(|p| p >= 50.0)
        || total_precip_12h.is_some_and(|mm| mm >= 1.0);

    let (rating, summary_tip) = if raining_now || rain_likely || effective_humidity >= 85.0 {
        (
            "不宜室外晾晒",
            "存在明显降水风险或空气湿度过高，衣物难以晾干且易返潮，建议室内通风或使用烘干设备。",
        )
    } else if max_prob_12h.is_some_and(|p| p >= 25.0)
        || effective_humidity >= 70.0
        || cur.cloud_cover >= 75.0
    {
        (
            "较适宜晾晒（需留意天气变化）",
            "整体可以晾晒，但湿度偏高或云量较多导致晾干偏慢，建议选择通风阳台并留意降雨变化。",
        )
    } else {
        (
            "非常适合洗晒",
            "降水风险低、空气湿度适中且光照/通风条件较好，适合晾晒衣物及被褥。",
        )
    };

    let mut lines = Vec::new();
    lines.push(format!("### 洗晒建议 · {city_name}"));
    lines.push(String::new());
    lines.push(format!("- **洗晒评级**：**{rating}**。{summary_tip}"));

    if let Some(avg_h) = avg_humidity_12h {
        lines.push(format!(
            "- **空气湿度**：当前相对湿度 **{:.0}%**，未来12小时平均湿度 **{:.0}%**。",
            cur.relative_humidity_2m, avg_h
        ));
    } else {
        lines.push(format!(
            "- **空气湿度**：当前相对湿度 **{:.0}%**。",
            cur.relative_humidity_2m
        ));
    }

    match (max_prob_12h, total_precip_12h) {
        (Some(p), Some(mm)) => lines.push(format!(
            "- **未来12小时降水风险**：最高降水概率 **{:.0}%**，预计累计降水量 **{:.1} mm**（当前实时降水 {:.1} mm）。",
            p, mm, cur.precipitation
        )),
        (Some(p), None) => lines.push(format!(
            "- **未来12小时降水风险**：最高降水概率 **{:.0}%**（当前实时降水 {:.1} mm）。",
            p, cur.precipitation
        )),
        _ => lines.push(format!(
            "- **降水情况**：当前天气 {}，实时降水 {:.1} mm（暂无逐小时降水概率数据）。",
            wmo_weather_description(cur.weather_code),
            cur.precipitation
        )),
    }

    let uv_part = uv
        .map(|v| format!("，紫外线指数 **{:.1}**（{}）", v, uv_level_label(v)))
        .unwrap_or_default();
    lines.push(format!(
        "- **光照与云量**：当前云量 **{:.0}%**{}。",
        cur.cloud_cover, uv_part
    ));

    let wind_tip = if cur.wind_gusts_10m >= 40.0 || cur.wind_speed_10m >= 28.0 {
        "风力偏大，室外晾晒务必夹紧防风衣夹，避免衣物被吹落。"
    } else if cur.wind_speed_10m >= 8.0 {
        "微风至和风有助于加快水分蒸发。"
    } else {
        "风速较弱，建议将衣物拉开间距以利通风。"
    };
    lines.push(format!(
        "- **通风与风速**：当前风速 **{}**（阵风 {}）。{}",
        format_wind(cur.wind_speed_10m, &ctx.wind_speed_unit),
        format_wind(cur.wind_gusts_10m, &ctx.wind_speed_unit),
        wind_tip
    ));

    lines.join("\n")
}

fn build_rain_risk(ctx: &WeatherContextSnapshot) -> String {
    let Some(bundle) = ctx.weather.as_ref() else {
        return missing_weather_response(&ctx.primary_city, RuleIntent::RainRisk);
    };

    let city_name = city_display_name(&bundle.city);
    let cur = &bundle.current;
    let next_24h = extract_upcoming_hours(bundle, 24);

    let mut lines = Vec::new();
    lines.push(format!("### 未来24小时降雨风险分析 · {city_name}"));
    lines.push(String::new());
    lines.push(format!(
        "- **当前实况**：{}，实时总降水 **{:.1} mm**（降雨 {:.1} mm / 阵雨 {:.1} mm / 降雪 {:.1} cm）。",
        wmo_weather_description(cur.weather_code),
        cur.precipitation,
        cur.rain,
        cur.showers,
        cur.snowfall
    ));

    if next_24h.is_empty() {
        if let Some(today) = bundle.daily.first() {
            let prob_str = today
                .precipitation_probability_max
                .map(|p| format!("最高降水概率 {:.0}%", p))
                .unwrap_or_else(|| "暂无日降水概率".to_string());
            let sum_str = today
                .precipitation_sum
                .map(|mm| format!("预计总降水量 {:.1} mm", mm))
                .unwrap_or_else(|| "暂无日降水量预测".to_string());
            lines.push(format!("- **今日日级预报**：{}，{}。", prob_str, sum_str));
        }
        lines.push("- **逐小时走势**：当前暂无逐小时预报数据，无法定位具体降雨时段。".to_string());
        return lines.join("\n");
    }

    let peak_prob_point = next_24h
        .iter()
        .filter_map(|pt| pt.precipitation_probability.map(|p| (*pt, p)))
        .max_by(|a, b| a.1.total_cmp(&b.1));
    let total_precip_24h = sum_precipitation(&next_24h);

    let risk_hours: Vec<&HourlyForecastPoint> = next_24h
        .iter()
        .copied()
        .filter(|pt| {
            pt.precipitation_probability.is_some_and(|p| p >= 30.0)
                || pt.precipitation.is_some_and(|mm| mm > 0.0)
                || is_rain_or_storm_code(pt.weather_code)
                || is_snow_code(pt.weather_code)
        })
        .collect();

    let peak_prob = peak_prob_point.map(|(_, p)| p).unwrap_or(0.0);
    let total_mm = total_precip_24h.unwrap_or(0.0);
    let risk_level = if cur.precipitation >= 2.0 || peak_prob >= 70.0 || total_mm >= 10.0 {
        "高风险（建议务必携带雨具并提前规划防雨）"
    } else if cur.precipitation > 0.0 || peak_prob >= 40.0 || total_mm >= 1.0 || !risk_hours.is_empty()
    {
        "中等风险（存在阶段性降水可能，外出建议备伞）"
    } else {
        "低风险（未来24小时整体无明显降水信号）"
    };

    lines.push(format!("- **总体风险等级**：**{risk_level}**。"));

    if let Some((pt, peak)) = peak_prob_point {
        lines.push(format!(
            "- **峰值降水概率**：**{:.0}%**（出现在本地时间 **{}**）。",
            peak,
            short_hour_label(&pt.time)
        ));
    }
    if let Some(mm) = total_precip_24h {
        lines.push(format!("- **未来24小时累计预计降水量**：**{:.1} mm**。", mm));
    }

    if risk_hours.is_empty() {
        lines.push("- **重点降雨时段**：未来24小时逐小时预报中未检出明显降雨时段。".to_string());
    } else {
        lines.push(format!(
            "- **需关注的本地降雨时段**（共 {} 个小时存在降水信号）：",
            risk_hours.len()
        ));
        for pt in risk_hours.iter().take(12) {
            let prob_text = pt
                .precipitation_probability
                .map(|p| format!("降水概率 {:.0}%", p))
                .unwrap_or_else(|| "降水概率 --".to_string());
            let mm_text = pt
                .precipitation
                .map(|mm| format!("降水量 {:.1} mm", mm))
                .unwrap_or_else(|| "降水量 --".to_string());
            lines.push(format!(
                "  - **{}**：{}，{}，{}",
                short_hour_label(&pt.time),
                wmo_weather_description(pt.weather_code),
                prob_text,
                mm_text
            ));
        }
        if risk_hours.len() > 12 {
            lines.push(format!(
                "  - （其余 {} 个降水时段已省略，可在小时预报图表中查看完整曲线）",
                risk_hours.len() - 12
            ));
        }
    }

    lines.join("\n")
}

fn build_compare(ctx: &WeatherContextSnapshot) -> String {
    let mut bundles: Vec<&WeatherBundle> = Vec::new();
    let mut seen_ids: HashSet<i64> = HashSet::new();

    if let Some(primary) = ctx.weather.as_ref() {
        seen_ids.insert(primary.city.id);
        bundles.push(primary);
    }
    for extra in &ctx.comparison_cities {
        if seen_ids.insert(extra.city.id) {
            bundles.push(extra);
        }
    }

    if bundles.is_empty() {
        return missing_weather_response(&ctx.primary_city, RuleIntent::Compare);
    }

    let mut lines = Vec::new();
    lines.push("### 多城市天气比较".to_string());
    lines.push(String::new());

    if bundles.len() == 1 {
        let only = bundles[0];
        let name = city_display_name(&only.city);
        lines.push(format!(
            "当前仅加载了 **{}** 一座城市的实时天气数据（当前 {}，{}，风速 {}），尚无其他对比城市的真实数据。",
            name,
            format_temp(only.current.temperature_2m, &ctx.temperature_unit),
            wmo_weather_description(only.current.weather_code),
            format_wind(only.current.wind_speed_10m, &ctx.wind_speed_unit)
        ));
        lines.push(String::new());
        lines.push("请在“城市管理”中添加并刷新至少一座其他城市，或在提问时选择对比城市后重试。".to_string());
        return lines.join("\n");
    }

    lines.push("| 城市 | 天气状况 | 当前气温（体感） | 今日高 / 低温 | 风速 | 最高降水概率 |".to_string());
    lines.push("| --- | --- | --- | --- | --- | --- |".to_string());

    for bundle in &bundles {
        let name = city_display_name(&bundle.city);
        let cond = wmo_weather_description(bundle.current.weather_code);
        let temp_cell = format!(
            "{}（{}）",
            format_temp(bundle.current.temperature_2m, &ctx.temperature_unit),
            format_temp(bundle.current.apparent_temperature, &ctx.temperature_unit)
        );
        let range_cell = bundle
            .daily
            .first()
            .map(|d| {
                format!(
                    "{} / {}",
                    format_temp(d.temperature_2m_max, &ctx.temperature_unit),
                    format_temp(d.temperature_2m_min, &ctx.temperature_unit)
                )
            })
            .unwrap_or_else(|| "--".to_string());
        let wind_cell = format_wind(bundle.current.wind_speed_10m, &ctx.wind_speed_unit);
        let rain_cell = resolve_city_rain_prob(bundle)
            .map(|p| format!("{:.0}%", p))
            .unwrap_or_else(|| "--".to_string());
        lines.push(format!(
            "| {name} | {cond} | {temp_cell} | {range_cell} | {wind_cell} | {rain_cell} |"
        ));
    }

    lines.push(String::new());
    lines.push("**对比要点**：".to_string());

    if let (Some(warmest), Some(coolest)) = (
        bundles
            .iter()
            .max_by(|a, b| a.current.temperature_2m.total_cmp(&b.current.temperature_2m)),
        bundles
            .iter()
            .min_by(|a, b| a.current.temperature_2m.total_cmp(&b.current.temperature_2m)),
    ) {
        let gap = (warmest.current.temperature_2m - coolest.current.temperature_2m).abs();
        lines.push(format!(
            "- **气温差异**：最暖城市为 **{}**（{}），最凉城市为 **{}**（{}），两地当前温差 **{}**。",
            city_display_name(&warmest.city),
            format_temp(warmest.current.temperature_2m, &ctx.temperature_unit),
            city_display_name(&coolest.city),
            format_temp(coolest.current.temperature_2m, &ctx.temperature_unit),
            format_temp_diff(gap, &ctx.temperature_unit)
        ));
    }

    if let Some((rainiest, prob)) = bundles
        .iter()
        .filter_map(|b| resolve_city_rain_prob(b).map(|p| (*b, p)))
        .max_by(|a, b| a.1.total_cmp(&b.1))
    {
        lines.push(format!(
            "- **降水风险最高**：**{}**（最高降水概率 **{:.0}%**）。",
            city_display_name(&rainiest.city),
            prob
        ));
    }

    if let Some(windiest) = bundles
        .iter()
        .max_by(|a, b| a.current.wind_speed_10m.total_cmp(&b.current.wind_speed_10m))
    {
        lines.push(format!(
            "- **风力最大**：**{}**（当前风速 **{}**）。",
            city_display_name(&windiest.city),
            format_wind(windiest.current.wind_speed_10m, &ctx.wind_speed_unit)
        ));
    }

    lines.join("\n")
}

fn build_travel(ctx: &WeatherContextSnapshot) -> String {
    let Some(bundle) = ctx.weather.as_ref() else {
        return missing_weather_response(&ctx.primary_city, RuleIntent::Travel);
    };

    let city_name = city_display_name(&bundle.city);
    let days: Vec<&DailyForecastPoint> = bundle.daily.iter().take(7).collect();

    if days.is_empty() {
        return format!(
            "### 旅行天气规划 · {city_name}\n\n当前已加载实时天气（{}，{}），但尚无未来多日预报数据，无法生成7天旅行规划。请刷新天气数据后重试。",
            wmo_weather_description(bundle.current.weather_code),
            format_temp(bundle.current.temperature_2m, &ctx.temperature_unit)
        );
    }

    let min_day = days
        .iter()
        .min_by(|a, b| a.temperature_2m_min.total_cmp(&b.temperature_2m_min))
        .copied();
    let max_day = days
        .iter()
        .max_by(|a, b| a.temperature_2m_max.total_cmp(&b.temperature_2m_max))
        .copied();
    let max_uv = days
        .iter()
        .filter_map(|d| d.uv_index_max)
        .max_by(|a, b| a.total_cmp(b));
    let max_wind = days
        .iter()
        .filter_map(|d| d.wind_speed_10m_max)
        .max_by(|a, b| a.total_cmp(b));

    let rainy_days: Vec<&DailyForecastPoint> = days
        .iter()
        .copied()
        .filter(|d| {
            d.precipitation_probability_max.is_some_and(|p| p >= 40.0)
                || d.precipitation_sum.is_some_and(|mm| mm >= 1.0)
                || is_rain_or_storm_code(d.weather_code)
                || is_snow_code(d.weather_code)
        })
        .collect();

    let mut lines = Vec::new();
    lines.push(format!(
        "### 未来 {} 天旅行天气规划 · {city_name}",
        days.len()
    ));
    lines.push(String::new());

    if !ctx.active_alerts.is_empty() {
        append_alerts_section(&mut lines, &ctx.active_alerts);
    }

    if let (Some(coldest), Some(hottest)) = (min_day, max_day) {
        lines.push(format!(
            "- **整体气温区间**：最低 **{}**（{}）至最高 **{}**（{}），全程跨度 **{}**。",
            format_temp(coldest.temperature_2m_min, &ctx.temperature_unit),
            coldest.date,
            format_temp(hottest.temperature_2m_max, &ctx.temperature_unit),
            hottest.date,
            format_temp_diff(
                (hottest.temperature_2m_max - coldest.temperature_2m_min).abs(),
                &ctx.temperature_unit
            )
        ));
    }

    if rainy_days.is_empty() {
        lines.push(format!(
            "- **雨雪日统计**：未来 {} 天内未见明显降水日，整体较利于户外行程安排。",
            days.len()
        ));
    } else {
        let rain_dates: Vec<String> = rainy_days
            .iter()
            .map(|d| {
                let mut detail = format!("{}（{}", d.date, wmo_weather_description(d.weather_code));
                if let Some(p) = d.precipitation_probability_max {
                    detail.push_str(&format!("，{:.0}%", p));
                }
                if let Some(mm) = d.precipitation_sum {
                    detail.push_str(&format!("，{:.1}mm", mm));
                }
                detail.push('）');
                detail
            })
            .collect();
        lines.push(format!(
            "- **需预留室内备选方案的雨雪日**（共 {} 天）：{}。",
            rainy_days.len(),
            rain_dates.join("、")
        ));
    }

    lines.push("- **逐日天气概览**：".to_string());
    for d in &days {
        let rain_part = match (d.precipitation_probability_max, d.precipitation_sum) {
            (Some(p), Some(mm)) => format!("降水 {:.0}% / {:.1} mm", p, mm),
            (Some(p), None) => format!("降水概率 {:.0}%", p),
            (None, Some(mm)) => format!("降水量 {:.1} mm", mm),
            (None, None) => "降水数据 --".to_string(),
        };
        lines.push(format!(
            "  - **{}**：{}，{} ~ {}，{}",
            d.date,
            wmo_weather_description(d.weather_code),
            format_temp(d.temperature_2m_min, &ctx.temperature_unit),
            format_temp(d.temperature_2m_max, &ctx.temperature_unit),
            rain_part
        ));
    }

    lines.push(String::new());
    lines.push("**行前打包清单（基于真实预报生成）**：".to_string());
    if let (Some(coldest), Some(hottest)) = (min_day, max_day) {
        if coldest.temperature_2m_min <= 5.0 {
            lines.push("- 保暖厚外套/羽绒服及保暖内搭（夜间或低温时段偏冷）。".to_string());
        } else if coldest.temperature_2m_min <= 15.0 {
            lines.push("- 防风外套或针织开衫（早晚微凉方便叠穿）。".to_string());
        }
        if hottest.temperature_2m_max >= 26.0 {
            lines.push("- 透气短袖、轻便换洗衣物与补水便携杯（白天气温较高）。".to_string());
        }
    }
    if !rainy_days.is_empty() {
        lines.push("- 折叠晴雨伞或轻便雨衣，以及一双防水防滑鞋。".to_string());
    }
    if let Some(uv) = max_uv {
        if uv >= 6.0 {
            lines.push(format!(
                "- 防晒霜、太阳镜及遮阳帽（期间最高紫外线指数可达 {:.1}，{}）。",
                uv,
                uv_level_label(uv)
            ));
        }
    }
    if let Some(w) = max_wind {
        if w >= 30.0 {
            lines.push(format!(
                "- 防风外衣（期间最大风速预计达 {}）。",
                format_wind(w, &ctx.wind_speed_unit)
            ));
        }
    }

    lines.join("\n")
}

fn build_history(ctx: &WeatherContextSnapshot) -> String {
    let city_name = city_display_name(&ctx.primary_city);

    if ctx.historical_days.is_empty() && ctx.local_records.is_empty() {
        return format!(
            "### 历史天气查询 · {city_name}\n\n当前尚未加载 {city_name} 的历史气象再分析数据，且本地数据库暂无累计观测记录，因此无法提供历史统计数值。\n\n建议操作：\n- 前往“历史天气”页面选择查询日期范围以拉取 Open-Meteo 历史再分析数据；\n- 持续使用应用刷新天气后，系统也会在本地自动累积实时观测记录。"
        );
    }

    let mut lines = Vec::new();
    lines.push(format!("### 历史天气与本地观测分析 · {city_name}"));
    lines.push(String::new());

    if !ctx.historical_days.is_empty() {
        let first_date = &ctx.historical_days[0].date;
        let last_date = &ctx.historical_days[ctx.historical_days.len() - 1].date;
        lines.push(format!(
            "#### 1. Open-Meteo 历史再分析数据（{} 至 {}，共 {} 天）",
            first_date,
            last_date,
            ctx.historical_days.len()
        ));
        lines.push(
            "> 说明：以下历史统计源自 **Open-Meteo 历史气象再分析数据（Historical Reanalysis）**，并非单一地面气象站逐分钟实测原始报文。".to_string()
        );

        let avg_mean = average_optional(ctx.historical_days.iter().filter_map(|d| d.temp_mean));
        let highest = ctx
            .historical_days
            .iter()
            .filter_map(|d| d.temp_max.map(|v| (&d.date, v)))
            .max_by(|a, b| a.1.total_cmp(&b.1));
        let lowest = ctx
            .historical_days
            .iter()
            .filter_map(|d| d.temp_min.map(|v| (&d.date, v)))
            .min_by(|a, b| a.1.total_cmp(&b.1));
        let precip_values: Vec<f64> = ctx
            .historical_days
            .iter()
            .filter_map(|d| d.precipitation_sum)
            .collect();
        let max_wind = ctx
            .historical_days
            .iter()
            .filter_map(|d| d.wind_speed_max.map(|v| (&d.date, v)))
            .max_by(|a, b| a.1.total_cmp(&b.1));

        if let Some(mean) = avg_mean {
            lines.push(format!(
                "- **区间平均气温**：**{}**。",
                format_temp(mean, &ctx.temperature_unit)
            ));
        }
        if let Some((date, max_t)) = highest {
            lines.push(format!(
                "- **区间最高气温**：**{}**（出现在 {}）。",
                format_temp(max_t, &ctx.temperature_unit),
                date
            ));
        }
        if let Some((date, min_t)) = lowest {
            lines.push(format!(
                "- **区间最低气温**：**{}**（出现在 {}）。",
                format_temp(min_t, &ctx.temperature_unit),
                date
            ));
        }
        if !precip_values.is_empty() {
            let total_precip: f64 = precip_values.iter().sum();
            let rainy_day_count = precip_values.iter().filter(|&&v| v > 0.1).count();
            lines.push(format!(
                "- **区间累计降水量**：**{:.1} mm**（有效降水日数：{} 天）。",
                total_precip, rainy_day_count
            ));
        }
        if let Some((date, w)) = max_wind {
            lines.push(format!(
                "- **区间最大日风速**：**{}**（出现在 {}）。",
                format_wind(w, &ctx.wind_speed_unit),
                date
            ));
        }

        if ctx.historical_days.len() <= 10 {
            lines.push("- **逐日再分析明细**：".to_string());
            for day in &ctx.historical_days {
                let cond = day
                    .weather_code
                    .map(wmo_weather_description)
                    .unwrap_or("天气代码未知");
                let min_s = day
                    .temp_min
                    .map(|v| format_temp(v, &ctx.temperature_unit))
                    .unwrap_or_else(|| "--".to_string());
                let max_s = day
                    .temp_max
                    .map(|v| format_temp(v, &ctx.temperature_unit))
                    .unwrap_or_else(|| "--".to_string());
                let rain_s = day
                    .precipitation_sum
                    .map(|v| format!("降水 {:.1} mm", v))
                    .unwrap_or_else(|| "降水 --".to_string());
                lines.push(format!(
                    "  - **{}**：{}，{} ~ {}，{}",
                    day.date, cond, min_s, max_s, rain_s
                ));
            }
        }
    } else {
        lines.push(
            "#### 1. Open-Meteo 历史再分析数据\n当前查询上下文中未包含 Open-Meteo 历史再分析区间数据。".to_string()
        );
    }

    lines.push(String::new());
    if !ctx.local_records.is_empty() {
        let first_ts = &ctx.local_records[0].recorded_at;
        let last_ts = &ctx.local_records[ctx.local_records.len() - 1].recorded_at;
        lines.push(format!(
            "#### 2. 本应用本地累计观测记录（共 {} 条，时间跨度：{} 至 {}）",
            ctx.local_records.len(),
            first_ts,
            last_ts
        ));

        let avg_temp = average_optional(ctx.local_records.iter().map(|r| r.temperature));
        let max_temp = ctx
            .local_records
            .iter()
            .max_by(|a, b| a.temperature.total_cmp(&b.temperature));
        let min_temp = ctx
            .local_records
            .iter()
            .min_by(|a, b| a.temperature.total_cmp(&b.temperature));
        let avg_humidity = average_optional(ctx.local_records.iter().filter_map(|r| r.humidity));
        let max_wind = ctx
            .local_records
            .iter()
            .filter_map(|r| r.wind_speed)
            .max_by(|a, b| a.total_cmp(b));
        let precip_vals: Vec<f64> = ctx
            .local_records
            .iter()
            .filter_map(|r| r.precipitation)
            .collect();

        if let Some(avg_t) = avg_temp {
            lines.push(format!(
                "- **本地记录平均气温**：**{}**。",
                format_temp(avg_t, &ctx.temperature_unit)
            ));
        }
        if let (Some(lo), Some(hi)) = (min_temp, max_temp) {
            lines.push(format!(
                "- **本地记录气温极值**：最低 **{}**（{}） / 最高 **{}**（{}）。",
                format_temp(lo.temperature, &ctx.temperature_unit),
                lo.recorded_at,
                format_temp(hi.temperature, &ctx.temperature_unit),
                hi.recorded_at
            ));
        }
        if let Some(h) = avg_humidity {
            lines.push(format!("- **本地记录平均湿度**：**{:.0}%**。", h));
        }
        if !precip_vals.is_empty() {
            let max_p = precip_vals
                .iter()
                .copied()
                .max_by(|a, b| a.total_cmp(b))
                .unwrap_or(0.0);
            lines.push(format!("- **本地记录单次最大降水量**：**{:.1} mm**。", max_p));
        }
        if let Some(w) = max_wind {
            lines.push(format!(
                "- **本地记录最大风速**：**{}**。",
                format_wind(w, &ctx.wind_speed_unit)
            ));
        }
    } else {
        lines.push(
            "#### 2. 本应用本地累计观测记录\n暂无本应用本地保存的观测记录（随着应用日常运行与刷新将自动累积）。".to_string()
        );
    }

    if ctx.weather.is_none() {
        lines.push(
            "\n> 提示：当前实时天气尚未加载，如需结合今日最新实况对比请先点击刷新。".to_string(),
        );
    }

    lines.join("\n")
}

fn append_alerts_section(lines: &mut Vec<String>, alerts: &[WeatherAlert]) {
    if alerts.is_empty() {
        lines.push("- **气象预警**：当前无生效官方气象预警。".to_string());
    } else {
        lines.push(format!(
            "- **生效气象预警（共 {} 条）**：",
            alerts.len()
        ));
        for alert in alerts {
            lines.push(format!(
                "  - **[{}] {}**：{}",
                alert.severity, alert.event, alert.headline
            ));
        }
    }
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| haystack.contains(needle))
}

fn city_display_name(city: &City) -> String {
    match city
        .local_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(local) => local.to_string(),
        None => city.name.clone(),
    }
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

fn wind_direction_label(deg: f64) -> &'static str {
    let normalized = ((deg % 360.0) + 360.0) % 360.0;
    let idx = (((normalized + 22.5) / 45.0).floor() as usize) % 8;
    match idx {
        0 => "北风",
        1 => "东北风",
        2 => "东风",
        3 => "东南风",
        4 => "南风",
        5 => "西南风",
        6 => "西风",
        _ => "西北风",
    }
}

pub fn wmo_weather_description(code: i32) -> &'static str {
    match code {
        0 => "晴朗",
        1 => "大部晴朗",
        2 => "局部多云",
        3 => "阴天",
        45 => "有雾",
        48 => "冻雾",
        51 => "小毛毛雨",
        53 => "中毛毛雨",
        55 => "密毛毛雨",
        56 => "轻冻毛毛雨",
        57 => "强冻毛毛雨",
        61 => "小雨",
        63 => "中雨",
        65 => "大雨",
        66 => "轻冻雨",
        67 => "强冻雨",
        71 => "小雪",
        73 => "中雪",
        75 => "大雪",
        77 => "雪粒",
        80 => "小阵雨",
        81 => "中阵雨",
        82 => "强阵雨",
        85 => "小阵雪",
        86 => "大阵雪",
        95 => "雷暴",
        96 => "雷暴伴轻冰雹",
        99 => "雷暴伴强冰雹",
        _ => "未知天气",
    }
}

fn is_rain_or_storm_code(code: i32) -> bool {
    matches!(code, 51..=67 | 80..=82 | 95..=99)
}

fn is_snow_code(code: i32) -> bool {
    matches!(code, 71..=77 | 85..=86)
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
        "轻度污染（敏感人群注意）"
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

fn resolve_current_uv(bundle: &WeatherBundle) -> Option<f64> {
    bundle
        .current
        .uv_index
        .or_else(|| bundle.air_quality.as_ref().and_then(|a| a.uv_index))
        .or_else(|| bundle.daily.first().and_then(|d| d.uv_index_max))
}

fn resolve_city_rain_prob(bundle: &WeatherBundle) -> Option<f64> {
    bundle
        .daily
        .first()
        .and_then(|d| d.precipitation_probability_max)
        .or_else(|| {
            let next_24h = extract_upcoming_hours(bundle, 24);
            max_rain_probability(&next_24h)
        })
}

fn extract_upcoming_hours(bundle: &WeatherBundle, count: usize) -> Vec<&HourlyForecastPoint> {
    if bundle.hourly.is_empty() || count == 0 {
        return Vec::new();
    }

    let current_hour_prefix = hour_prefix(&bundle.current.time);
    let upcoming: Vec<&HourlyForecastPoint> = bundle
        .hourly
        .iter()
        .filter(|pt| hour_prefix(&pt.time).cmp(current_hour_prefix) != Ordering::Less)
        .take(count)
        .collect();

    if upcoming.is_empty() {
        bundle.hourly.iter().take(count).collect()
    } else {
        upcoming
    }
}

fn hour_prefix(ts: &str) -> &str {
    // ISO 8601 "YYYY-MM-DDTHH:MM" -> "YYYY-MM-DDTHH" (13 ASCII bytes)
    ts.get(..13).unwrap_or(ts)
}

fn short_hour_label(ts: &str) -> String {
    if let Some((date_part, time_part)) = ts.split_once('T').or_else(|| ts.split_once(' ')) {
        let short_date = date_part.get(5..10).unwrap_or(date_part);
        let short_time = time_part.get(..5).unwrap_or(time_part);
        format!("{short_date} {short_time}")
    } else {
        ts.to_string()
    }
}

fn max_rain_probability(points: &[&HourlyForecastPoint]) -> Option<f64> {
    points
        .iter()
        .filter_map(|p| p.precipitation_probability)
        .max_by(|a, b| a.total_cmp(b))
}

fn sum_precipitation(points: &[&HourlyForecastPoint]) -> Option<f64> {
    let mut has_any = false;
    let mut sum = 0.0;
    for pt in points {
        if let Some(v) = pt.precipitation {
            has_any = true;
            sum += v;
        }
    }
    if has_any {
        Some(sum)
    } else {
        None
    }
}

fn average_optional<I: IntoIterator<Item = f64>>(iter: I) -> Option<f64> {
    let mut count = 0usize;
    let mut sum = 0.0;
    for v in iter {
        sum += v;
        count += 1;
    }
    if count == 0 {
        None
    } else {
        Some(sum / count as f64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AirQualityData, CurrentWeather};

    fn sample_city(id: i64, name: &str, local_name: &str) -> City {
        City {
            id,
            name: name.to_string(),
            local_name: Some(local_name.to_string()),
            country: "China".to_string(),
            country_code: "CN".to_string(),
            admin1: local_name.to_string(),
            latitude: 31.23,
            longitude: 121.47,
            timezone: "Asia/Shanghai".to_string(),
            is_default: id == 1,
            sort_order: id as i32,
            is_auto_located: false,
            created_at: "2025-05-01T00:00:00Z".to_string(),
            updated_at: "2025-05-01T00:00:00Z".to_string(),
        }
    }

    fn sample_weather_bundle(
        city: City,
        temp: f64,
        feels: f64,
        weather_code: i32,
        wind_speed: f64,
        rain_prob_peak: f64,
    ) -> WeatherBundle {
        WeatherBundle {
            city,
            timezone: "Asia/Shanghai".to_string(),
            utc_offset_seconds: 28800,
            current: CurrentWeather {
                time: "2025-05-10T10:00".to_string(),
                temperature_2m: temp,
                apparent_temperature: feels,
                relative_humidity_2m: 68.0,
                precipitation: 0.4,
                rain: 0.4,
                showers: 0.0,
                snowfall: 0.0,
                weather_code,
                cloud_cover: 60.0,
                pressure_msl: 1011.0,
                wind_speed_10m: wind_speed,
                wind_direction_10m: 135.0,
                wind_gusts_10m: wind_speed + 14.0,
                visibility: Some(4200.0),
                uv_index: Some(6.5),
                is_day: true,
            },
            hourly: vec![
                HourlyForecastPoint {
                    time: "2025-05-10T10:00".to_string(),
                    temperature_2m: temp,
                    apparent_temperature: Some(feels),
                    precipitation_probability: Some(20.0),
                    precipitation: Some(0.0),
                    weather_code: 2,
                    wind_speed_10m: Some(wind_speed),
                    wind_direction_10m: Some(135.0),
                    relative_humidity_2m: Some(65.0),
                    uv_index: Some(6.5),
                    visibility: Some(6000.0),
                    is_day: true,
                },
                HourlyForecastPoint {
                    time: "2025-05-10T14:00".to_string(),
                    temperature_2m: temp + 2.5,
                    apparent_temperature: Some(feels + 2.0),
                    precipitation_probability: Some(rain_prob_peak),
                    precipitation: Some(3.2),
                    weather_code: 61,
                    wind_speed_10m: Some(wind_speed + 4.0),
                    wind_direction_10m: Some(150.0),
                    relative_humidity_2m: Some(82.0),
                    uv_index: Some(4.0),
                    visibility: Some(3500.0),
                    is_day: true,
                },
                HourlyForecastPoint {
                    time: "2025-05-10T18:00".to_string(),
                    temperature_2m: temp - 1.5,
                    apparent_temperature: Some(feels - 1.5),
                    precipitation_probability: Some(10.0),
                    precipitation: Some(0.0),
                    weather_code: 1,
                    wind_speed_10m: Some(10.0),
                    wind_direction_10m: Some(120.0),
                    relative_humidity_2m: Some(58.0),
                    uv_index: Some(1.0),
                    visibility: Some(10000.0),
                    is_day: true,
                },
            ],
            daily: vec![
                DailyForecastPoint {
                    date: "2025-05-10".to_string(),
                    weather_code: 61,
                    temperature_2m_max: temp + 4.0,
                    temperature_2m_min: temp - 7.0,
                    sunrise: Some("2025-05-10T05:05".to_string()),
                    sunset: Some("2025-05-10T18:40".to_string()),
                    uv_index_max: Some(7.0),
                    precipitation_sum: Some(3.6),
                    precipitation_probability_max: Some(rain_prob_peak),
                    wind_speed_10m_max: Some(wind_speed + 8.0),
                    wind_direction_10m_dominant: Some(140.0),
                },
                DailyForecastPoint {
                    date: "2025-05-11".to_string(),
                    weather_code: 1,
                    temperature_2m_max: temp + 6.0,
                    temperature_2m_min: temp - 4.0,
                    sunrise: Some("2025-05-11T05:04".to_string()),
                    sunset: Some("2025-05-11T18:41".to_string()),
                    uv_index_max: Some(8.2),
                    precipitation_sum: Some(0.0),
                    precipitation_probability_max: Some(10.0),
                    wind_speed_10m_max: Some(18.0),
                    wind_direction_10m_dominant: Some(120.0),
                },
            ],
            air_quality: Some(AirQualityData {
                time: "2025-05-10T10:00".to_string(),
                european_aqi: Some(32.0),
                us_aqi: Some(54.0),
                pm2_5: Some(14.5),
                pm10: Some(28.0),
                carbon_monoxide: None,
                nitrogen_dioxide: None,
                ozone: None,
                uv_index: Some(6.5),
                data_source: "Open-Meteo Air Quality".to_string(),
            }),
            data_source: "Open-Meteo Forecast".to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: "2025-05-10T10:01:00Z".to_string(),
            warning_message: None,
        }
    }

    fn full_context() -> WeatherContextSnapshot {
        let shanghai = sample_city(1, "Shanghai", "上海");
        let beijing = sample_city(2, "Beijing", "北京");
        WeatherContextSnapshot {
            primary_city: shanghai.clone(),
            weather: Some(sample_weather_bundle(shanghai, 21.5, 20.0, 61, 18.0, 75.0)),
            active_alerts: vec![WeatherAlert {
                id: 1,
                alert_uid: "alert-1".to_string(),
                city_id: 1,
                provider: "NWS/CMA".to_string(),
                severity: "Moderate".to_string(),
                urgency: "Expected".to_string(),
                certainty: "Likely".to_string(),
                event: "雷电黄色预警".to_string(),
                headline: "预计未来6小时内可能发生雷电活动".to_string(),
                description: "请注意防雷防雨。".to_string(),
                instruction: Some("减少户外停留并远离空旷高处。".to_string()),
                area_desc: "上海市".to_string(),
                effective_at: None,
                onset_at: None,
                expires_at: None,
                ends_at: None,
                source_url: None,
                status: "active".to_string(),
                notified_at: None,
                fetched_at: "2025-05-10T10:00:00Z".to_string(),
            }],
            comparison_cities: vec![sample_weather_bundle(beijing, 15.0, 13.5, 0, 26.0, 15.0)],
            historical_days: vec![
                HistoricalWeatherDay {
                    date: "2025-05-01".to_string(),
                    temp_max: Some(25.0),
                    temp_min: Some(14.0),
                    temp_mean: Some(19.5),
                    precipitation_sum: Some(0.0),
                    rain_sum: Some(0.0),
                    snowfall_sum: Some(0.0),
                    wind_speed_max: Some(20.0),
                    weather_code: Some(1),
                    sunrise: None,
                    sunset: None,
                    data_source: "Open-Meteo Archive".to_string(),
                },
                HistoricalWeatherDay {
                    date: "2025-05-02".to_string(),
                    temp_max: Some(22.0),
                    temp_min: Some(13.0),
                    temp_mean: Some(17.5),
                    precipitation_sum: Some(8.4),
                    rain_sum: Some(8.4),
                    snowfall_sum: Some(0.0),
                    wind_speed_max: Some(31.5),
                    weather_code: Some(63),
                    sunrise: None,
                    sunset: None,
                    data_source: "Open-Meteo Archive".to_string(),
                },
            ],
            local_records: vec![
                LocalWeatherRecord {
                    id: 1,
                    city_id: 1,
                    recorded_at: "2025-05-09T09:00:00Z".to_string(),
                    temperature: 19.2,
                    apparent_temperature: Some(18.5),
                    humidity: Some(62.0),
                    precipitation: Some(0.0),
                    wind_speed: Some(12.0),
                    pressure: Some(1014.0),
                    weather_code: Some(2),
                    data_source: "Open-Meteo".to_string(),
                },
                LocalWeatherRecord {
                    id: 2,
                    city_id: 1,
                    recorded_at: "2025-05-10T09:00:00Z".to_string(),
                    temperature: 21.0,
                    apparent_temperature: Some(20.2),
                    humidity: Some(70.0),
                    precipitation: Some(0.4),
                    wind_speed: Some(18.0),
                    pressure: Some(1011.0),
                    weather_code: Some(61),
                    data_source: "Open-Meteo".to_string(),
                },
            ],
            temperature_unit: "celsius".to_string(),
            wind_speed_unit: "kmh".to_string(),
        }
    }

    fn empty_context() -> WeatherContextSnapshot {
        WeatherContextSnapshot {
            primary_city: sample_city(1, "Shanghai", "上海"),
            weather: None,
            active_alerts: vec![],
            comparison_cities: vec![],
            historical_days: vec![],
            local_records: vec![],
            temperature_unit: "celsius".to_string(),
            wind_speed_unit: "kmh".to_string(),
        }
    }

    #[test]
    fn detects_all_nine_intents_from_explicit_and_natural_prompts() {
        assert_eq!(detect_intent("随便问问", Some("summary")), RuleIntent::Summary);
        assert_eq!(detect_intent("随便问问", Some("clothing")), RuleIntent::Clothing);
        assert_eq!(detect_intent("随便问问", Some("commute")), RuleIntent::Commute);
        assert_eq!(detect_intent("随便问问", Some("exercise")), RuleIntent::Exercise);
        assert_eq!(detect_intent("随便问问", Some("laundry")), RuleIntent::Laundry);
        assert_eq!(detect_intent("随便问问", Some("rain_risk")), RuleIntent::RainRisk);
        assert_eq!(detect_intent("随便问问", Some("compare")), RuleIntent::Compare);
        assert_eq!(detect_intent("随便问问", Some("travel")), RuleIntent::Travel);
        assert_eq!(detect_intent("随便问问", Some("history")), RuleIntent::History);

        assert_eq!(detect_intent("今天天气怎么样？", None), RuleIntent::Summary);
        assert_eq!(detect_intent("今天穿什么衣服合适？", None), RuleIntent::Clothing);
        assert_eq!(detect_intent("明天开车通勤路况如何", None), RuleIntent::Commute);
        assert_eq!(detect_intent("适合去户外跑步吗", None), RuleIntent::Exercise);
        assert_eq!(detect_intent("今天适合洗衣服晒被子吗", None), RuleIntent::Laundry);
        assert_eq!(detect_intent("未来24小时降雨风险如何，要带伞吗", None), RuleIntent::RainRisk);
        assert_eq!(detect_intent("对比一下北京和上海天气", None), RuleIntent::Compare);
        assert_eq!(detect_intent("未来7天旅行打包建议", None), RuleIntent::Travel);
        assert_eq!(detect_intent("查一下过去一周的历史天气", None), RuleIntent::History);

        assert_eq!(detect_intent("What should I wear today?", None), RuleIntent::Clothing);
        assert_eq!(detect_intent("Good time for running outdoor?", None), RuleIntent::Exercise);
        assert_eq!(detect_intent("Compare weather across cities", None), RuleIntent::Compare);
    }

    #[test]
    fn generates_grounded_responses_for_all_nine_intents() {
        let ctx = full_context();

        let summary = generate_local_advice("今日天气总结", Some("summary"), &ctx);
        assert!(summary.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(summary.contains("21.5°C"));
        assert!(summary.contains("20.0°C"));
        assert!(summary.contains("68%"));
        assert!(summary.contains("US AQI 54"));
        assert!(summary.contains("雷电黄色预警"));

        let clothing = generate_local_advice("穿衣建议", Some("clothing"), &ctx);
        assert!(clothing.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(clothing.contains("20.0°C"));
        assert!(clothing.contains("11.0°C")); // max 25.5 - min 14.5
        assert!(clothing.contains("75%"));

        let commute = generate_local_advice("出行建议", Some("commute"), &ctx);
        assert!(commute.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(commute.contains("雷电黄色预警"));
        assert!(commute.contains("4.2 km"));
        assert!(commute.contains("32.0 km/h")); // gusts 18 + 14

        let exercise = generate_local_advice("运动建议", Some("exercise"), &ctx);
        assert!(exercise.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(exercise.contains("PM2.5 14.5"));
        assert!(exercise.contains("05-10 18:00")); // best clear window

        let laundry = generate_local_advice("洗晒建议", Some("laundry"), &ctx);
        assert!(laundry.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(laundry.contains("不宜室外晾晒"));
        assert!(laundry.contains("75%"));

        let rain = generate_local_advice("降雨风险", Some("rain_risk"), &ctx);
        assert!(rain.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(rain.contains("05-10 14:00"));
        assert!(rain.contains("75%"));
        assert!(rain.contains("3.2 mm"));

        let compare = generate_local_advice("多城市对比", Some("compare"), &ctx);
        assert!(compare.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(compare.contains("上海"));
        assert!(compare.contains("北京"));
        assert!(compare.contains("21.5°C"));
        assert!(compare.contains("15.0°C"));
        assert!(compare.contains("6.5°C"));

        let travel = generate_local_advice("旅行规划", Some("travel"), &ctx);
        assert!(travel.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(travel.contains("2025-05-10"));
        assert!(travel.contains("2025-05-11"));
        assert!(travel.contains("打包清单"));

        let history = generate_local_advice("历史天气", Some("history"), &ctx);
        assert!(history.starts_with(LOCAL_RULE_ENGINE_BADGE));
        assert!(history.contains("Open-Meteo 历史气象再分析数据"));
        assert!(history.contains("25.0°C"));
        assert!(history.contains("13.0°C"));
        assert!(history.contains("8.4 mm"));
        assert!(history.contains("本应用本地累计观测记录"));
        assert!(history.contains("19.2°C"));
    }

    #[test]
    fn zero_hallucinated_metrics_when_weather_data_is_missing_for_all_nine_intents() {
        let ctx = empty_context();
        let all_intents = [
            "summary",
            "clothing",
            "commute",
            "exercise",
            "laundry",
            "rain_risk",
            "compare",
            "travel",
            "history",
        ];

        for intent in all_intents {
            let output = generate_local_advice("请分析", Some(intent), &ctx);
            assert!(
                output.starts_with(LOCAL_RULE_ENGINE_BADGE),
                "intent={intent} missing badge"
            );
            assert!(
                output.contains("尚未") && (output.contains("刷新") || output.contains("历史天气")),
                "intent={intent} must honestly state data is not loaded: {output}"
            );
            for forbidden in ["°C", "°F", "%", "km/h", "m/s", "mph", " mm", "hPa", "AQI"] {
                assert!(
                    !output.contains(forbidden),
                    "intent={intent} fabricated metric token `{forbidden}` in: {output}"
                );
            }
        }
    }

    #[test]
    fn honors_fahrenheit_and_ms_units() {
        let mut ctx = full_context();
        ctx.temperature_unit = "fahrenheit".to_string();
        ctx.wind_speed_unit = "ms".to_string();

        let summary = generate_local_advice("summary", Some("summary"), &ctx);
        // 21.5°C = 70.7°F, 18.0 km/h = 5.0 m/s
        assert!(summary.contains("70.7°F"));
        assert!(summary.contains("5.0 m/s"));
    }
}
