use crate::models::{AmbientState, DesktopTheme, WeatherBundle};

const SOLAR_PHASE_WINDOW_MINUTES: i32 = 45;
const MINUTES_PER_DAY: i32 = 24 * 60;

/// Maps an Open-Meteo / WMO weather code to a normalized weather scene identifier.
///
/// Returned values are strictly aligned with frontend `src/utils/wmo.ts`:
/// `"clear"`, `"partly-cloudy"`, `"cloudy"`, `"fog"`, `"rain"`, `"snow"`, `"thunderstorm"`.
pub fn wmo_to_scene(code: i32) -> &'static str {
    match code {
        0 | 1 => "clear",
        2 => "partly-cloudy",
        3 => "cloudy",
        45 | 48 => "fog",
        51 | 53 | 55 | 56 | 57 | 61 | 63 | 65 | 66 | 67 | 80 | 81 | 82 => "rain",
        71 | 73 | 75 | 77 | 85 | 86 => "snow",
        95 | 96 | 99 => "thunderstorm",
        _ => "partly-cloudy",
    }
}

/// Parses wall-clock `HH:MM` (in city local time, without timezone conversion) into minutes since midnight (`0..1440`).
///
/// Accepts formats such as:
/// - `"2025-07-15T05:12"`
/// - `"2025-07-15T05:12:30"`
/// - `"2025-07-15T05:12:00+08:00"`
/// - `"2025-07-15 05:12"`
/// - `"05:12"`
fn parse_local_hhmm_minutes(raw: &str) -> Option<i32> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let time_part = if let Some((_, after_t)) = trimmed.split_once('T') {
        after_t
    } else if let Some((_, after_t_lower)) = trimmed.split_once('t') {
        after_t_lower
    } else if let Some((_, after_space)) = trimmed.rsplit_once(' ') {
        after_space
    } else {
        trimmed
    };

    // Strip any trailing timezone suffix (`Z`, `+HH:MM`, `-HH:MM`) while keeping city wall-clock HH:MM.
    let clock = time_part
        .split(['Z', 'z', '+', '-'])
        .next()
        .unwrap_or(time_part)
        .trim();

    let mut parts = clock.split(':');
    let hour_str = parts.next()?.trim();
    let min_str = parts.next()?.trim();

    let hour: i32 = hour_str.parse().ok()?;
    let minute: i32 = min_str.parse().ok()?;

    if !(0..=23).contains(&hour) || !(0..=59).contains(&minute) {
        return None;
    }

    Some(hour * 60 + minute)
}

fn circular_minute_distance(a: i32, b: i32) -> i32 {
    let diff = (a - b).abs();
    diff.min(MINUTES_PER_DAY - diff)
}

/// Computes the city's solar phase (`"sunrise"`, `"day"`, `"sunset"`, `"night"`) using city-local wall-clock time.
///
/// - Within ±45 minutes of `sunrise` -> `"sunrise"`
/// - Within ±45 minutes of `sunset` -> `"sunset"`
/// - Otherwise `is_day == true` -> `"day"`, else `"night"`
pub fn compute_solar_phase(
    current_time: &str,
    sunrise: Option<&str>,
    sunset: Option<&str>,
    is_day: bool,
) -> &'static str {
    if let Some(now_min) = parse_local_hhmm_minutes(current_time) {
        let sunrise_dist = sunrise
            .and_then(parse_local_hhmm_minutes)
            .map(|sr| circular_minute_distance(now_min, sr))
            .filter(|&d| d <= SOLAR_PHASE_WINDOW_MINUTES);

        let sunset_dist = sunset
            .and_then(parse_local_hhmm_minutes)
            .map(|ss| circular_minute_distance(now_min, ss))
            .filter(|&d| d <= SOLAR_PHASE_WINDOW_MINUTES);

        match (sunrise_dist, sunset_dist) {
            (Some(sr_d), Some(ss_d)) => {
                if sr_d <= ss_d {
                    return "sunrise";
                } else {
                    return "sunset";
                }
            }
            (Some(_), None) => return "sunrise",
            (None, Some(_)) => return "sunset",
            (None, None) => {}
        }
    }

    if is_day {
        "day"
    } else {
        "night"
    }
}

/// Extracts today's `(sunrise, sunset)` strings from a `WeatherBundle`, matching `bundle.current.time`'s date when available.
pub fn extract_today_solar_times(bundle: &WeatherBundle) -> (Option<String>, Option<String>) {
    let current_date = bundle
        .current
        .time
        .trim()
        .get(0..10)
        .filter(|s| s.len() == 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-');

    let today = current_date
        .and_then(|d| bundle.daily.iter().find(|day| day.date == d))
        .or_else(|| bundle.daily.first());

    match today {
        Some(day) => (day.sunrise.clone(), day.sunset.clone()),
        None => (None, None),
    }
}

/// Returns `(scene, solar_phase)` for a `WeatherBundle`.
pub fn scene_and_phase_from_bundle(bundle: &WeatherBundle) -> (&'static str, &'static str) {
    let scene = wmo_to_scene(bundle.current.weather_code);
    let (sunrise, sunset) = extract_today_solar_times(bundle);
    let phase = compute_solar_phase(
        &bundle.current.time,
        sunrise.as_deref(),
        sunset.as_deref(),
        bundle.current.is_day,
    );
    (scene, phase)
}

fn scene_label_zh(scene: &str) -> &'static str {
    match scene {
        "clear" => "晴朗",
        "partly-cloudy" => "局部多云",
        "cloudy" => "阴天",
        "fog" => "有雾",
        "rain" => "降雨",
        "snow" => "降雪",
        "thunderstorm" => "雷暴",
        _ => "多云",
    }
}

fn phase_label_zh(phase: &str) -> &'static str {
    match phase {
        "sunrise" => "日出时段",
        "day" => "白天",
        "sunset" => "日落时段",
        "night" => "夜间",
        _ => "当前时段",
    }
}

fn extract_hhmm_display(raw: Option<&str>) -> Option<String> {
    let mins = raw.and_then(parse_local_hhmm_minutes)?;
    Some(format!("{:02}:{:02}", mins / 60, mins % 60))
}

fn fallback_default_theme() -> DesktopTheme {
    DesktopTheme {
        id: 0,
        slug: "weather-auto-clear".to_string(),
        name: "晴空澄蓝".to_string(),
        category: "weather".to_string(),
        trigger_scene: "clear".to_string(),
        time_phase: "day".to_string(),
        gradient_css: "linear-gradient(160deg, #1558b0 0%, #287be0 48%, #4da3f5 100%)".to_string(),
        accent_color: "#38bdf8".to_string(),
        surface_opacity: 0.90,
        animation_intensity: "normal".to_string(),
        is_builtin: true,
        is_active: true,
        data_source: "weather_ambient".to_string(),
        created_at: String::new(),
        updated_at: String::new(),
    }
}

fn find_by_slug<'a>(themes: &'a [DesktopTheme], slug: &str) -> Option<&'a DesktopTheme> {
    themes.iter().find(|t| t.slug.eq_ignore_ascii_case(slug))
}

fn find_by_scene_and_phase<'a>(
    themes: &'a [DesktopTheme],
    scene: &str,
    phase: &str,
) -> Option<&'a DesktopTheme> {
    themes.iter().find(|t| {
        t.trigger_scene.eq_ignore_ascii_case(scene) && t.time_phase.eq_ignore_ascii_case(phase)
    })
}

fn find_by_scene_any_phase<'a>(themes: &'a [DesktopTheme], scene: &str) -> Option<&'a DesktopTheme> {
    themes.iter().find(|t| {
        t.trigger_scene.eq_ignore_ascii_case(scene)
            && (t.time_phase.eq_ignore_ascii_case("any")
                || t.time_phase.eq_ignore_ascii_case("day"))
    })
}

fn find_by_phase<'a>(themes: &'a [DesktopTheme], phase: &str) -> Option<&'a DesktopTheme> {
    themes.iter().find(|t| {
        t.time_phase.eq_ignore_ascii_case(phase) || t.category.eq_ignore_ascii_case(phase)
    })
}

fn pick_auto_theme<'a>(
    themes: &'a [DesktopTheme],
    scene: &str,
    phase: &str,
) -> Option<&'a DesktopTheme> {
    // 1. Precipitation weather scenes (rain/thunderstorm, snow) take top visual priority.
    match scene {
        "thunderstorm" | "rain" => {
            if let Some(t) = find_by_scene_and_phase(themes, scene, phase) {
                return Some(t);
            }
            if scene == "thunderstorm" {
                if let Some(t) = find_by_scene_any_phase(themes, "thunderstorm") {
                    return Some(t);
                }
            }
            if let Some(t) = find_by_slug(themes, "weather-rain-slate") {
                return Some(t);
            }
            if let Some(t) = find_by_scene_any_phase(themes, "rain") {
                return Some(t);
            }
        }
        "snow" => {
            if let Some(t) = find_by_scene_and_phase(themes, "snow", phase) {
                return Some(t);
            }
            if let Some(t) = find_by_slug(themes, "weather-snow-frost") {
                return Some(t);
            }
            if let Some(t) = find_by_scene_any_phase(themes, "snow") {
                return Some(t);
            }
        }
        _ => {}
    }

    // 2. Solar phase ambient transitions: sunrise, sunset, night.
    match phase {
        "sunrise" => {
            if let Some(t) = find_by_slug(themes, "weather-sunrise-gold") {
                return Some(t);
            }
            if let Some(t) = find_by_phase(themes, "sunrise") {
                return Some(t);
            }
        }
        "sunset" => {
            if let Some(t) = find_by_slug(themes, "weather-sunset-amber") {
                return Some(t);
            }
            if let Some(t) = find_by_phase(themes, "sunset") {
                return Some(t);
            }
        }
        "night" => {
            if let Some(t) = find_by_slug(themes, "weather-night-indigo") {
                return Some(t);
            }
            if let Some(t) = find_by_phase(themes, "night") {
                return Some(t);
            }
        }
        _ => {}
    }

    // 3. Daytime sky scenes (clear, partly-cloudy, cloudy, fog).
    if let Some(t) = find_by_scene_and_phase(themes, scene, phase) {
        return Some(t);
    }
    if let Some(t) = find_by_scene_any_phase(themes, scene) {
        return Some(t);
    }
    if let Some(t) = find_by_slug(themes, "weather-auto-clear") {
        return Some(t);
    }

    themes
        .iter()
        .find(|t| t.is_active)
        .or_else(|| themes.first())
}

fn build_auto_reason(
    scene: &str,
    phase: &str,
    theme_name: &str,
    sunrise_at: Option<&str>,
    sunset_at: Option<&str>,
    low_power_mode: bool,
) -> String {
    let scene_zh = scene_label_zh(scene);
    let phase_zh = phase_label_zh(phase);

    let base = match scene {
        "rain" | "thunderstorm" => format!(
            "检测到当前天气为{}（{}），已自动切换至雨景氛围主题「{}」",
            scene_zh, phase_zh, theme_name
        ),
        "snow" => format!(
            "检测到当前天气为{}（{}），已自动切换至雪景氛围主题「{}」",
            scene_zh, phase_zh, theme_name
        ),
        _ => match phase {
            "sunrise" => match extract_hhmm_display(sunrise_at) {
                Some(sr) => format!(
                    "当前处于日出前后时段（日出 {}，{}），已自动切换至日出氛围主题「{}」",
                    sr, scene_zh, theme_name
                ),
                None => format!(
                    "当前处于日出时段（{}），已自动切换至日出氛围主题「{}」",
                    scene_zh, theme_name
                ),
            },
            "sunset" => match extract_hhmm_display(sunset_at) {
                Some(ss) => format!(
                    "当前处于日落前后时段（日落 {}，{}），已自动切换至日落氛围主题「{}」",
                    ss, scene_zh, theme_name
                ),
                None => format!(
                    "当前处于日落时段（{}），已自动切换至日落氛围主题「{}」",
                    scene_zh, theme_name
                ),
            },
            "night" => format!(
                "当前处于夜间时段（{}），已自动切换至夜间氛围主题「{}」",
                scene_zh, theme_name
            ),
            _ => format!(
                "当前天气为{}（{}），已自动匹配氛围主题「{}」",
                scene_zh, phase_zh, theme_name
            ),
        },
    };

    if low_power_mode {
        format!("{}（低功耗模式已降低动效强度）", base)
    } else {
        base
    }
}

/// Resolves the effective `AmbientState` given persisted themes, auto-theme / low-power preferences,
/// and the optional active city's `WeatherBundle`.
pub fn resolve_ambient_state(
    mut themes: Vec<DesktopTheme>,
    auto_theme_enabled: bool,
    low_power_mode: bool,
    bundle: Option<&WeatherBundle>,
) -> AmbientState {
    let (current_scene, current_time_phase, sunrise_at, sunset_at) = match bundle {
        Some(b) => {
            let (sr, ss) = extract_today_solar_times(b);
            let scene = wmo_to_scene(b.current.weather_code);
            let phase = compute_solar_phase(
                &b.current.time,
                sr.as_deref(),
                ss.as_deref(),
                b.current.is_day,
            );
            (scene.to_string(), phase.to_string(), sr, ss)
        }
        None => ("clear".to_string(), "day".to_string(), None, None),
    };

    let (mut active_theme, resolved_reason) = if auto_theme_enabled {
        if let Some(_b) = bundle {
            let selected = pick_auto_theme(&themes, &current_scene, &current_time_phase)
                .cloned()
                .unwrap_or_else(fallback_default_theme);
            let reason = build_auto_reason(
                &current_scene,
                &current_time_phase,
                &selected.name,
                sunrise_at.as_deref(),
                sunset_at.as_deref(),
                low_power_mode,
            );
            (selected, reason)
        } else {
            let selected = themes
                .iter()
                .find(|t| t.is_active)
                .or_else(|| find_by_slug(&themes, "weather-auto-clear"))
                .or_else(|| themes.first())
                .cloned()
                .unwrap_or_else(fallback_default_theme);
            let base = format!(
                "已开启天气自动主题，尚未获取当前城市实况天气，暂使用主题「{}」",
                selected.name
            );
            let reason = if low_power_mode {
                format!("{}（低功耗模式已降低动效强度）", base)
            } else {
                base
            };
            (selected, reason)
        }
    } else {
        let selected = themes
            .iter()
            .find(|t| t.is_active)
            .or_else(|| themes.first())
            .cloned()
            .unwrap_or_else(fallback_default_theme);
        let base = format!(
            "已关闭自动氛围切换，当前保持手动选定主题「{}」",
            selected.name
        );
        let reason = if low_power_mode {
            format!("{}（低功耗模式已降低动效强度）", base)
        } else {
            base
        };
        (selected, reason)
    };

    active_theme.is_active = true;
    if low_power_mode && active_theme.animation_intensity.eq_ignore_ascii_case("normal") {
        active_theme.animation_intensity = "low".to_string();
    }

    for theme in &mut themes {
        theme.is_active = theme.id == active_theme.id && theme.slug == active_theme.slug;
    }

    AmbientState {
        auto_theme_enabled,
        low_power_mode,
        current_time_phase,
        current_scene,
        active_theme,
        themes,
        sunrise_at,
        sunset_at,
        resolved_reason,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{City, CurrentWeather, DailyForecastPoint};

    fn sample_themes() -> Vec<DesktopTheme> {
        let specs = [
            (
                1,
                "weather-auto-clear",
                "晴空澄蓝",
                "weather",
                "clear",
                "day",
                true,
            ),
            (
                2,
                "weather-sunrise-gold",
                "晨曦暖金",
                "sunrise",
                "any",
                "sunrise",
                false,
            ),
            (
                3,
                "weather-sunset-amber",
                "暮色琥珀",
                "sunset",
                "any",
                "sunset",
                false,
            ),
            (
                4,
                "weather-night-indigo",
                "静谧夜靛",
                "night",
                "any",
                "night",
                false,
            ),
            (
                5,
                "weather-rain-slate",
                "雨幕青灰",
                "weather",
                "rain",
                "any",
                false,
            ),
            (
                6,
                "weather-snow-frost",
                "初雪霜蓝",
                "weather",
                "snow",
                "any",
                false,
            ),
        ];

        specs
            .into_iter()
            .map(
                |(id, slug, name, category, trigger_scene, time_phase, is_active)| DesktopTheme {
                    id,
                    slug: slug.to_string(),
                    name: name.to_string(),
                    category: category.to_string(),
                    trigger_scene: trigger_scene.to_string(),
                    time_phase: time_phase.to_string(),
                    gradient_css: "linear-gradient(160deg, #111 0%, #333 100%)".to_string(),
                    accent_color: "#38bdf8".to_string(),
                    surface_opacity: 0.90,
                    animation_intensity: "normal".to_string(),
                    is_builtin: true,
                    is_active,
                    data_source: "weather_ambient".to_string(),
                    created_at: "2026-01-01T00:00:00Z".to_string(),
                    updated_at: "2026-01-01T00:00:00Z".to_string(),
                },
            )
            .collect()
    }

    fn sample_bundle(
        time: &str,
        weather_code: i32,
        is_day: bool,
        sunrise: Option<&str>,
        sunset: Option<&str>,
    ) -> WeatherBundle {
        WeatherBundle {
            city: City {
                id: 1,
                name: "北京".to_string(),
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
                created_at: "2026-01-01T00:00:00Z".to_string(),
                updated_at: "2026-01-01T00:00:00Z".to_string(),
            },
            timezone: "Asia/Shanghai".to_string(),
            utc_offset_seconds: 28800,
            current: CurrentWeather {
                time: time.to_string(),
                temperature_2m: 22.0,
                apparent_temperature: 22.0,
                relative_humidity_2m: 55.0,
                precipitation: 0.0,
                rain: 0.0,
                showers: 0.0,
                snowfall: 0.0,
                weather_code,
                cloud_cover: 15.0,
                pressure_msl: 1013.0,
                wind_speed_10m: 8.0,
                wind_direction_10m: 180.0,
                wind_gusts_10m: 12.0,
                visibility: Some(10000.0),
                uv_index: Some(4.0),
                is_day,
            },
            hourly: vec![],
            daily: vec![DailyForecastPoint {
                date: "2026-06-15".to_string(),
                weather_code,
                temperature_2m_max: 28.0,
                temperature_2m_min: 16.0,
                sunrise: sunrise.map(ToOwned::to_owned),
                sunset: sunset.map(ToOwned::to_owned),
                uv_index_max: Some(8.0),
                precipitation_sum: Some(0.0),
                precipitation_probability_max: Some(10.0),
                wind_speed_10m_max: Some(15.0),
                wind_direction_10m_dominant: Some(180.0),
            }],
            air_quality: None,
            data_source: "open_meteo_forecast".to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: "2026-06-15T06:00:00Z".to_string(),
            warning_message: None,
        }
    }

    #[test]
    fn test_wmo_to_scene_coverage() {
        assert_eq!(wmo_to_scene(0), "clear");
        assert_eq!(wmo_to_scene(1), "clear");
        assert_eq!(wmo_to_scene(2), "partly-cloudy");
        assert_eq!(wmo_to_scene(3), "cloudy");
        assert_eq!(wmo_to_scene(45), "fog");
        assert_eq!(wmo_to_scene(48), "fog");
        assert_eq!(wmo_to_scene(51), "rain");
        assert_eq!(wmo_to_scene(63), "rain");
        assert_eq!(wmo_to_scene(82), "rain");
        assert_eq!(wmo_to_scene(71), "snow");
        assert_eq!(wmo_to_scene(86), "snow");
        assert_eq!(wmo_to_scene(95), "thunderstorm");
        assert_eq!(wmo_to_scene(99), "thunderstorm");
        assert_eq!(wmo_to_scene(999), "partly-cloudy");
    }

    #[test]
    fn test_compute_solar_phase_boundaries() {
        let sr = Some("2026-06-15T05:00");
        let ss = Some("2026-06-15T19:30");

        // Pre-dawn within 45 min of sunrise (even though is_day is false)
        assert_eq!(compute_solar_phase("2026-06-15T04:15", sr, ss, false), "sunrise");
        assert_eq!(compute_solar_phase("2026-06-15T05:00", sr, ss, true), "sunrise");
        assert_eq!(compute_solar_phase("2026-06-15T05:45", sr, ss, true), "sunrise");

        // Just outside sunrise window
        assert_eq!(compute_solar_phase("2026-06-15T04:14", sr, ss, false), "night");
        assert_eq!(compute_solar_phase("2026-06-15T05:46", sr, ss, true), "day");

        // Midday
        assert_eq!(compute_solar_phase("2026-06-15T13:00", sr, ss, true), "day");

        // Sunset window ±45 min (including post-sunset dusk when is_day is false)
        assert_eq!(compute_solar_phase("2026-06-15T18:45", sr, ss, true), "sunset");
        assert_eq!(compute_solar_phase("2026-06-15T19:30", sr, ss, false), "sunset");
        assert_eq!(compute_solar_phase("2026-06-15T20:15", sr, ss, false), "sunset");

        // Just outside sunset window
        assert_eq!(compute_solar_phase("2026-06-15T18:44", sr, ss, true), "day");
        assert_eq!(compute_solar_phase("2026-06-15T20:16", sr, ss, false), "night");

        // Preserves city local time with explicit RFC3339 offset (does NOT shift to UTC)
        assert_eq!(
            compute_solar_phase(
                "2026-06-15T05:10:00+09:00",
                Some("2026-06-15T05:00:00+09:00"),
                Some("2026-06-15T19:30:00+09:00"),
                true
            ),
            "sunrise"
        );

        // Fallback when sunrise/sunset unavailable
        assert_eq!(compute_solar_phase("2026-06-15T12:00", None, None, true), "day");
        assert_eq!(compute_solar_phase("2026-06-15T23:00", None, None, false), "night");
    }

    #[test]
    fn test_resolve_ambient_state_auto_selection() {
        let sr = Some("2026-06-15T05:00");
        let ss = Some("2026-06-15T19:30");

        // Clear day -> weather-auto-clear
        let clear_day = sample_bundle("2026-06-15T12:00", 0, true, sr, ss);
        let state = resolve_ambient_state(sample_themes(), true, false, Some(&clear_day));
        assert_eq!(state.current_scene, "clear");
        assert_eq!(state.current_time_phase, "day");
        assert_eq!(state.active_theme.slug, "weather-auto-clear");
        assert!(state.resolved_reason.contains("晴朗"));

        // Sunrise clear -> weather-sunrise-gold
        let sunrise_clear = sample_bundle("2026-06-15T05:20", 1, true, sr, ss);
        let state = resolve_ambient_state(sample_themes(), true, false, Some(&sunrise_clear));
        assert_eq!(state.current_time_phase, "sunrise");
        assert_eq!(state.active_theme.slug, "weather-sunrise-gold");
        assert!(state.resolved_reason.contains("05:00"));

        // Sunset partly cloudy -> weather-sunset-amber
        let sunset_cloud = sample_bundle("2026-06-15T19:40", 2, false, sr, ss);
        let state = resolve_ambient_state(sample_themes(), true, false, Some(&sunset_cloud));
        assert_eq!(state.current_time_phase, "sunset");
        assert_eq!(state.active_theme.slug, "weather-sunset-amber");
        assert!(state.resolved_reason.contains("19:30"));

        // Clear night -> weather-night-indigo
        let night_clear = sample_bundle("2026-06-15T23:00", 0, false, sr, ss);
        let state = resolve_ambient_state(sample_themes(), true, false, Some(&night_clear));
        assert_eq!(state.current_time_phase, "night");
        assert_eq!(state.active_theme.slug, "weather-night-indigo");

        // Rain / Thunderstorm overrides time-of-day -> weather-rain-slate
        let night_rain = sample_bundle("2026-06-15T23:00", 63, false, sr, ss);
        let state = resolve_ambient_state(sample_themes(), true, false, Some(&night_rain));
        assert_eq!(state.current_scene, "rain");
        assert_eq!(state.active_theme.slug, "weather-rain-slate");

        let storm = sample_bundle("2026-06-15T19:35", 95, true, sr, ss);
        let state = resolve_ambient_state(sample_themes(), true, false, Some(&storm));
        assert_eq!(state.current_scene, "thunderstorm");
        assert_eq!(state.active_theme.slug, "weather-rain-slate");

        // Snow -> weather-snow-frost + low power reduces animation intensity
        let snow = sample_bundle("2026-06-15T14:00", 73, true, sr, ss);
        let state = resolve_ambient_state(sample_themes(), true, true, Some(&snow));
        assert_eq!(state.current_scene, "snow");
        assert_eq!(state.active_theme.slug, "weather-snow-frost");
        assert_eq!(state.active_theme.animation_intensity, "low");
        assert!(state.resolved_reason.contains("低功耗模式"));
    }

    #[test]
    fn test_resolve_ambient_state_manual_mode_respects_active_theme() {
        let mut themes = sample_themes();
        for t in &mut themes {
            t.is_active = t.slug == "weather-sunset-amber";
        }
        let rain_bundle = sample_bundle(
            "2026-06-15T12:00",
            65,
            true,
            Some("2026-06-15T05:00"),
            Some("2026-06-15T19:30"),
        );

        let state = resolve_ambient_state(themes, false, false, Some(&rain_bundle));
        assert!(!state.auto_theme_enabled);
        assert_eq!(state.current_scene, "rain");
        assert_eq!(state.current_time_phase, "day");
        assert_eq!(state.active_theme.slug, "weather-sunset-amber");
        assert!(state.resolved_reason.contains("手动选定"));
    }

    #[test]
    fn test_resolve_ambient_state_manual_fallback_to_first_theme() {
        let mut themes = sample_themes();
        for t in &mut themes {
            t.is_active = false;
        }
        let state = resolve_ambient_state(themes, false, false, None);
        assert_eq!(state.active_theme.slug, "weather-auto-clear");
        assert!(state.active_theme.is_active);
    }
}
