use chrono::{DateTime, Duration, Utc};

use crate::error::{AppError, AppResult};
use crate::models::{
    AutomationAction, AutomationCondition, AutomationExecution, AutomationRule,
    AutomationRuleInput, AutomationTrigger, City, WeatherAlert, WeatherBundle,
};

pub const ALLOWED_ACTIONS: &[&str] = &[
    "windows_notification",
    "switch_ambient_theme",
    "expand_widget",
    "play_alert_sound",
    "generate_ai_summary",
];

pub const ALLOWED_TRIGGERS: &[&str] = &[
    "temperature",
    "precipitation_probability",
    "wind_speed",
    "weather_alert",
    "air_quality",
    "sunrise_sunset",
    "schedule",
];

pub const ALLOWED_OPERATORS: &[&str] = &["gt", "gte", "lt", "lte", "eq", "contains", "any"];

pub const ALLOWED_CONDITION_KINDS: &[&str] = &[
    "time_window",
    "city",
    "weather_state",
    "temperature_range",
    "compound",
];

pub const SECURITY_REJECT_ACTION_MSG: &str =
    "安全限制：仅允许白名单内置动作，严禁执行任意 PowerShell/CMD/Shell 命令";

pub const MAX_RETRIES_UPPER_BOUND: i32 = 5;

#[derive(Debug, Clone)]
pub struct AutomationEvalContext<'a> {
    pub city: &'a City,
    pub bundle: &'a WeatherBundle,
    pub active_alerts: &'a [WeatherAlert],
    pub solar_phase: &'a str,
    pub local_hour: u32,
    pub event_id: Option<&'a str>,
}

pub trait AutomationActionExecutor: Send + Sync {
    fn execute_action(
        &self,
        action: &AutomationAction,
        rule: &AutomationRule,
        ctx: &AutomationEvalContext<'_>,
    ) -> AppResult<String>;
}

/// Validates a user-submitted automation rule against strict structural and security allowlists.
pub fn validate_rule_input(input: &AutomationRuleInput) -> AppResult<()> {
    if input.name.trim().is_empty() {
        return Err(AppError::Validation("自动化规则名称不能为空".to_string()));
    }

    if input.actions.is_empty() {
        return Err(AppError::Validation(
            "自动化规则至少需要配置一个内置动作".to_string(),
        ));
    }

    if input.cooldown_minutes < 0 {
        return Err(AppError::Validation(
            "冷却时间 (cooldown_minutes) 不能为负数".to_string(),
        ));
    }

    if !(0..=MAX_RETRIES_UPPER_BOUND).contains(&input.max_retries) {
        return Err(AppError::Validation(format!(
            "最大重试次数 (max_retries) 必须在 0..={} 之间",
            MAX_RETRIES_UPPER_BOUND
        )));
    }

    let trigger_kind = input.trigger.kind.trim();
    if !ALLOWED_TRIGGERS.contains(&trigger_kind) {
        return Err(AppError::Validation(format!(
            "不支持的触发器类型: {}（仅支持 {}）",
            input.trigger.kind,
            ALLOWED_TRIGGERS.join(", ")
        )));
    }

    let operator = input.trigger.operator.trim().to_ascii_lowercase();
    if !ALLOWED_OPERATORS.contains(&operator.as_str()) {
        return Err(AppError::Validation(format!(
            "不支持的触发器比较操作符: {}（仅支持 {}）",
            input.trigger.operator,
            ALLOWED_OPERATORS.join(", ")
        )));
    }

    if let Some(threshold) = input.trigger.threshold {
        if !threshold.is_finite() {
            return Err(AppError::Validation("触发器阈值必须为有限数值".to_string()));
        }
    }

    for condition in &input.conditions {
        let cond_kind = condition.kind.trim();
        if !ALLOWED_CONDITION_KINDS.contains(&cond_kind) {
            return Err(AppError::Validation(format!(
                "不支持的条件类型: {}（仅支持 {}）",
                condition.kind,
                ALLOWED_CONDITION_KINDS.join(", ")
            )));
        }

        let logic = condition.logic.trim().to_ascii_lowercase();
        if !logic.is_empty() && logic != "and" && logic != "or" {
            return Err(AppError::Validation(format!(
                "不支持的条件组合逻辑: {}（仅支持 and / or）",
                condition.logic
            )));
        }

        if let Some(start_hour) = condition.start_hour {
            if start_hour > 23 {
                return Err(AppError::Validation(format!(
                    "时间窗口开始小时无效: {}（范围 0..=23）",
                    start_hour
                )));
            }
        }
        if let Some(end_hour) = condition.end_hour {
            if end_hour > 23 {
                return Err(AppError::Validation(format!(
                    "时间窗口结束小时无效: {}（范围 0..=23）",
                    end_hour
                )));
            }
        }
        if let Some(min_val) = condition.min_value {
            if !min_val.is_finite() {
                return Err(AppError::Validation("条件最小值必须为有限数值".to_string()));
            }
        }
        if let Some(max_val) = condition.max_value {
            if !max_val.is_finite() {
                return Err(AppError::Validation("条件最大值必须为有限数值".to_string()));
            }
        }
    }

    // Strict action security allowlist: hard-reject any action not in ALLOWED_ACTIONS
    // (including shell / powershell / cmd / exec / script or any arbitrary command execution).
    for action in &input.actions {
        let action_kind = action.kind.trim();
        if !ALLOWED_ACTIONS.contains(&action_kind) {
            return Err(AppError::Validation(SECURITY_REJECT_ACTION_MSG.to_string()));
        }
    }

    Ok(())
}

/// Maps WMO weather codes to canonical desktop weather scene keys.
pub fn weather_scene_from_code(weather_code: i32) -> &'static str {
    match weather_code {
        0 => "clear",
        1 | 2 => "partly-cloudy",
        3 => "cloudy",
        45 | 48 => "fog",
        51 | 53 | 55 | 56 | 57 | 61 | 63 | 65 | 66 | 67 | 80 | 81 | 82 => "rain",
        71 | 73 | 75 | 77 | 85 | 86 => "snow",
        95 | 96 | 99 => "thunderstorm",
        _ => "cloudy",
    }
}

/// Evaluates an automation trigger against live weather/alert/solar context.
/// Returns `(matched, human_readable_chinese_summary)` citing actual observed values.
pub fn evaluate_trigger(
    trigger: &AutomationTrigger,
    ctx: &AutomationEvalContext<'_>,
) -> (bool, String) {
    let city_name = city_display_name(ctx.city);
    let kind = trigger.kind.trim();
    let op = trigger.operator.trim().to_ascii_lowercase();
    let op_sym = operator_symbol(&op);

    match kind {
        "temperature" => {
            let temp = ctx.bundle.current.temperature_2m;
            if !temp.is_finite() {
                return (false, format!("{} 当前气温数据无效", city_name));
            }
            let matched = compare_numeric(temp, &op, trigger.threshold);
            let summary = format_numeric_summary(
                &city_name,
                "当前气温",
                &format!("{:.1}°C", temp),
                &op,
                op_sym,
                trigger.threshold.map(|t| format!("{:.1}°C", t)),
                matched,
            );
            (matched, summary)
        }
        "precipitation_probability" => {
            let max_prob = max_next_6h_precip_probability(ctx.bundle);
            match max_prob {
                Some(prob) => {
                    let matched = compare_numeric(prob, &op, trigger.threshold);
                    let summary = format_numeric_summary(
                        &city_name,
                        "未来6小时最高降水概率",
                        &format!("{:.0}%", prob),
                        &op,
                        op_sym,
                        trigger.threshold.map(|t| format!("{:.0}%", t)),
                        matched,
                    );
                    (matched, summary)
                }
                None => (
                    false,
                    format!("{} 未来6小时暂无降水概率预报数据", city_name),
                ),
            }
        }
        "wind_speed" => {
            let wind = ctx.bundle.current.wind_speed_10m;
            if !wind.is_finite() {
                return (false, format!("{} 当前风速数据无效", city_name));
            }
            let matched = compare_numeric(wind, &op, trigger.threshold);
            let summary = format_numeric_summary(
                &city_name,
                "当前风速",
                &format!("{:.1} km/h", wind),
                &op,
                op_sym,
                trigger.threshold.map(|t| format!("{:.1} km/h", t)),
                matched,
            );
            (matched, summary)
        }
        "weather_alert" => evaluate_weather_alert_trigger(trigger, ctx, &city_name, &op),
        "air_quality" => {
            let observed = ctx.bundle.air_quality.as_ref().and_then(|aq| {
                aq.us_aqi
                    .filter(|v| v.is_finite())
                    .map(|v| (v, "US AQI"))
                    .or_else(|| {
                        aq.european_aqi
                            .filter(|v| v.is_finite())
                            .map(|v| (v, "EU AQI"))
                    })
            });
            match observed {
                Some((aqi, label)) => {
                    let matched = compare_numeric(aqi, &op, trigger.threshold);
                    let summary = format_numeric_summary(
                        &city_name,
                        &format!("当前空气质量 {}", label),
                        &format!("{:.0}", aqi),
                        &op,
                        op_sym,
                        trigger.threshold.map(|t| format!("{:.0}", t)),
                        matched,
                    );
                    (matched, summary)
                }
                None => (
                    false,
                    format!("{} 当前暂无空气质量监测数据（无法评估 AQI）", city_name),
                ),
            }
        }
        "sunrise_sunset" => {
            let phase = ctx.solar_phase.trim().to_ascii_lowercase();
            let phase_cn = solar_phase_label(&phase);
            let target = trigger
                .value_text
                .as_deref()
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty());

            let matched = match op.as_str() {
                "any" => phase == "sunrise" || phase == "sunset",
                "eq" => match target.as_deref() {
                    Some("any") | Some("both") | None => phase == "sunrise" || phase == "sunset",
                    Some("日出") | Some("sunrise") => phase == "sunrise",
                    Some("日落") | Some("sunset") => phase == "sunset",
                    Some(other) => phase == other,
                },
                "contains" => match target.as_deref() {
                    None => phase == "sunrise" || phase == "sunset",
                    Some("日出") => phase == "sunrise",
                    Some("日落") => phase == "sunset",
                    Some(other) => phase.contains(other) || phase_cn.contains(other),
                },
                _ => match target.as_deref() {
                    Some(other) => phase == other,
                    None => phase == "sunrise" || phase == "sunset",
                },
            };

            let target_desc = target
                .as_deref()
                .map(|t| format!("目标阶段 {}", t))
                .unwrap_or_else(|| "日出/日落阶段".to_string());
            let state_text = if matched { "已匹配" } else { "未匹配" };
            let summary = format!(
                "{} 当前太阳阶段为 {}（{} {}）",
                city_name, phase_cn, state_text, target_desc
            );
            (matched, summary)
        }
        "schedule" => {
            let hour = ctx.local_hour % 24;
            let hour_f = hour as f64;
            let (matched, expected_desc) = match op.as_str() {
                "any" => (true, "任意整点".to_string()),
                "eq" => {
                    if let Some(th) = trigger.threshold.filter(|v| v.is_finite()) {
                        let target_hour = th.round() as i64;
                        let ok = (0..=23).contains(&target_hour) && hour as i64 == target_hour;
                        (ok, format!("{:02}:00", target_hour.clamp(0, 23)))
                    } else if let Some(parsed) = trigger
                        .value_text
                        .as_deref()
                        .and_then(parse_schedule_hour)
                    {
                        (hour == parsed, format!("{:02}:00", parsed))
                    } else {
                        (false, "未设置定时小时".to_string())
                    }
                }
                "contains" => {
                    if let Some(text) = trigger
                        .value_text
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        let hours: Vec<u32> = text
                            .split([',', ';', ' '])
                            .filter_map(parse_schedule_hour)
                            .collect();
                        (hours.contains(&hour), format!("计划时段 [{}]", text))
                    } else if let Some(th) = trigger.threshold.filter(|v| v.is_finite()) {
                        let target_hour = th.round() as i64;
                        let ok = (0..=23).contains(&target_hour) && hour as i64 == target_hour;
                        (ok, format!("{:02}:00", target_hour.clamp(0, 23)))
                    } else {
                        (false, "未设置计划时段".to_string())
                    }
                }
                "gt" | "gte" | "lt" | "lte" => {
                    let ok = compare_numeric(hour_f, &op, trigger.threshold);
                    let desc = trigger
                        .threshold
                        .map(|t| format!("{} {:02}:00", op_sym, (t.round() as i64).clamp(0, 23)))
                        .unwrap_or_else(|| "缺少时间阈值".to_string());
                    (ok, desc)
                }
                _ => (false, "无效定时操作符".to_string()),
            };

            let state_text = if matched { "满足" } else { "未满足" };
            let summary = format!(
                "{} 当前本地时间 {:02}:00（{}定时条件：{}）",
                city_name, hour, state_text, expected_desc
            );
            (matched, summary)
        }
        other => (false, format!("不支持的触发器类型: {}", other)),
    }
}

/// Evaluates compound conditions with per-condition `and` / `or` logic.
/// An empty condition list always evaluates to `true`.
pub fn evaluate_conditions(
    conditions: &[AutomationCondition],
    ctx: &AutomationEvalContext<'_>,
) -> bool {
    if conditions.is_empty() {
        return true;
    }

    let mut acc = evaluate_single_condition(&conditions[0], ctx);
    for cond in &conditions[1..] {
        let current = evaluate_single_condition(cond, ctx);
        if cond.logic.trim().eq_ignore_ascii_case("or") {
            acc = acc || current;
        } else {
            acc = acc && current;
        }
    }
    acc
}

/// Evaluates whether a rule is enabled and satisfies both its trigger and all conditions.
pub fn evaluate_rule(rule: &AutomationRule, ctx: &AutomationEvalContext<'_>) -> (bool, String) {
    if !rule.enabled {
        return (false, format!("规则「{}」已禁用", rule.name));
    }
    let (trigger_matched, trigger_summary) = evaluate_trigger(&rule.trigger, ctx);
    if !trigger_matched {
        return (false, trigger_summary);
    }
    if !evaluate_conditions(&rule.conditions, ctx) {
        return (
            false,
            format!("{}，但未通过附加条件过滤", trigger_summary),
        );
    }
    (true, trigger_summary)
}

/// Returns whether the rule is still inside its cooldown window as of `now`.
pub fn is_rule_in_cooldown(rule: &AutomationRule, now: DateTime<Utc>) -> bool {
    if rule.cooldown_minutes <= 0 {
        return false;
    }
    let Some(last_str) = rule.last_triggered_at.as_deref() else {
        return false;
    };
    let Ok(last_dt) = DateTime::parse_from_rfc3339(last_str) else {
        return false;
    };
    let elapsed = now.signed_duration_since(last_dt.with_timezone(&Utc));
    elapsed < Duration::minutes(rule.cooldown_minutes as i64)
}

/// Computes a deterministic deduplication key for a rule firing on a specific city.
pub fn compute_dedup_key(rule: &AutomationRule, city_id: i64) -> String {
    format!(
        "rule:{}:v{}:city:{}:trigger:{}",
        rule.id, rule.rule_version, city_id, rule.trigger.kind
    )
}

/// Executes an automation rule's allowlisted actions with bounded retry and cooldown suppression.
pub fn execute_rule_with_retry<E: AutomationActionExecutor>(
    rule: &AutomationRule,
    ctx: &AutomationEvalContext<'_>,
    is_test: bool,
    cooldown_hit: bool,
    executor: &E,
) -> AutomationExecution {
    let dedup_key = compute_dedup_key(rule, ctx.city.id);
    let (_, trigger_summary) = evaluate_trigger(&rule.trigger, ctx);
    let executed_at = Utc::now().to_rfc3339();

    // Cooldown suppression (ignored for explicit dry-run / manual test executions)
    if !is_test && cooldown_hit {
        return AutomationExecution {
            id: 0,
            rule_id: rule.id,
            rule_version: rule.rule_version,
            city_id: Some(ctx.city.id),
            event_id: ctx.event_id.map(ToOwned::to_owned),
            dedup_key,
            is_test,
            attempt: 0,
            status: "skipped_cooldown".to_string(),
            trigger_summary,
            actions_executed: Vec::new(),
            error_message: None,
            executed_at,
        };
    }

    if rule.actions.is_empty() {
        return AutomationExecution {
            id: 0,
            rule_id: rule.id,
            rule_version: rule.rule_version,
            city_id: Some(ctx.city.id),
            event_id: ctx.event_id.map(ToOwned::to_owned),
            dedup_key,
            is_test,
            attempt: 0,
            status: "failed".to_string(),
            trigger_summary,
            actions_executed: Vec::new(),
            error_message: Some("规则未配置任何可执行动作".to_string()),
            executed_at,
        };
    }

    // Defense-in-depth: verify every action is in ALLOWED_ACTIONS before dispatching anything.
    for action in &rule.actions {
        if !ALLOWED_ACTIONS.contains(&action.kind.trim()) {
            return AutomationExecution {
                id: 0,
                rule_id: rule.id,
                rule_version: rule.rule_version,
                city_id: Some(ctx.city.id),
                event_id: ctx.event_id.map(ToOwned::to_owned),
                dedup_key,
                is_test,
                attempt: 1,
                status: "failed".to_string(),
                trigger_summary,
                actions_executed: Vec::new(),
                error_message: Some(SECURITY_REJECT_ACTION_MSG.to_string()),
                executed_at,
            };
        }
    }

    let max_attempts = rule.max_retries.clamp(0, MAX_RETRIES_UPPER_BOUND) + 1;
    let mut actions_executed = Vec::with_capacity(rule.actions.len());
    let mut errors = Vec::new();
    let mut highest_attempt: i32 = 1;
    let mut had_retry_recovery = false;
    let mut any_failed = false;

    for action in &rule.actions {
        let mut succeeded = false;
        let mut last_error: Option<String> = None;

        for attempt_num in 1..=max_attempts {
            highest_attempt = highest_attempt.max(attempt_num);
            match executor.execute_action(action, rule, ctx) {
                Ok(detail) => {
                    let trimmed = detail.trim();
                    if trimmed.is_empty() {
                        actions_executed.push(action.kind.clone());
                    } else if trimmed.starts_with(&action.kind) {
                        actions_executed.push(trimmed.to_string());
                    } else {
                        actions_executed.push(format!("{}: {}", action.kind, trimmed));
                    }
                    if attempt_num > 1 {
                        had_retry_recovery = true;
                    }
                    succeeded = true;
                    break;
                }
                Err(err) => {
                    last_error = Some(err.to_string());
                }
            }
        }

        if !succeeded {
            any_failed = true;
            errors.push(format!(
                "动作 {} 执行失败（已尝试 {} 次）: {}",
                action.kind,
                max_attempts,
                last_error.unwrap_or_else(|| "未知错误".to_string())
            ));
        }
    }

    let status = if any_failed {
        "failed"
    } else if had_retry_recovery {
        "retried_success"
    } else {
        "success"
    };

    AutomationExecution {
        id: 0,
        rule_id: rule.id,
        rule_version: rule.rule_version,
        city_id: Some(ctx.city.id),
        event_id: ctx.event_id.map(ToOwned::to_owned),
        dedup_key,
        is_test,
        attempt: highest_attempt,
        status: status.to_string(),
        trigger_summary,
        actions_executed,
        error_message: if errors.is_empty() {
            None
        } else {
            Some(errors.join("; "))
        },
        executed_at,
    }
}

/// Plays a safe native Windows standard system beep using Win32 `MessageBeep` (zero shell execution).
#[cfg(windows)]
pub fn play_safe_system_beep(sound_kind: Option<&str>) {
    use windows::Win32::System::Diagnostics::Debug::MessageBeep;
    use windows::Win32::UI::WindowsAndMessaging::{
        MB_ICONASTERISK, MB_ICONEXCLAMATION, MB_ICONHAND, MB_ICONQUESTION, MB_OK,
    };

    let style = match sound_kind
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("warning") | Some("exclamation") | Some("alert") => MB_ICONEXCLAMATION,
        Some("error") | Some("critical") | Some("severe") | Some("hand") => MB_ICONHAND,
        Some("info") | Some("asterisk") | Some("notification") => MB_ICONASTERISK,
        Some("question") => MB_ICONQUESTION,
        _ => MB_OK,
    };

    unsafe {
        let _ = MessageBeep(style);
    }
}

/// No-op fallback on non-Windows platforms (zero shell execution).
#[cfg(not(windows))]
pub fn play_safe_system_beep(_sound_kind: Option<&str>) {}

// ============================================================================
// Internal Helpers
// ============================================================================

fn city_display_name(city: &City) -> String {
    city.local_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(city.name.as_str())
        .to_string()
}

fn compare_numeric(observed: f64, op: &str, threshold: Option<f64>) -> bool {
    match op {
        "any" => true,
        "gt" => threshold.is_some_and(|t| t.is_finite() && observed > t),
        "gte" => threshold.is_some_and(|t| t.is_finite() && observed >= t),
        "lt" => threshold.is_some_and(|t| t.is_finite() && observed < t),
        "lte" => threshold.is_some_and(|t| t.is_finite() && observed <= t),
        "eq" => threshold.is_some_and(|t| t.is_finite() && (observed - t).abs() < 1e-6),
        _ => false,
    }
}

fn operator_symbol(op: &str) -> &str {
    match op {
        "gt" => ">",
        "gte" => ">=",
        "lt" => "<",
        "lte" => "<=",
        "eq" => "=",
        "contains" => "包含",
        "any" => "任意",
        _ => op,
    }
}

fn format_numeric_summary(
    city_name: &str,
    metric_label: &str,
    observed_str: &str,
    op: &str,
    op_sym: &str,
    threshold_str: Option<String>,
    matched: bool,
) -> String {
    if op == "any" {
        return format!("{} {} {}（任意值触发）", city_name, metric_label, observed_str);
    }
    let state = if matched { "满足" } else { "未满足" };
    match threshold_str {
        Some(th) => format!(
            "{} {} {}（{} {} {}）",
            city_name, metric_label, observed_str, state, op_sym, th
        ),
        None => format!(
            "{} {} {}（缺少比较阈值）",
            city_name, metric_label, observed_str
        ),
    }
}

fn max_next_6h_precip_probability(bundle: &WeatherBundle) -> Option<f64> {
    if bundle.hourly.is_empty() {
        return None;
    }

    let start_idx = bundle
        .current
        .time
        .get(..13)
        .and_then(|cur_prefix| {
            bundle
                .hourly
                .iter()
                .position(|h| h.time.get(..13).is_some_and(|hp| hp >= cur_prefix))
        })
        .unwrap_or(0);

    bundle.hourly[start_idx..]
        .iter()
        .take(6)
        .filter_map(|h| h.precipitation_probability)
        .filter(|v| v.is_finite())
        .reduce(f64::max)
}

fn severity_rank(severity: &str) -> Option<i32> {
    match severity.trim().to_ascii_lowercase().as_str() {
        "minor" | "blue" | "蓝色" => Some(1),
        "moderate" | "yellow" | "黄色" => Some(2),
        "severe" | "orange" | "橙色" => Some(3),
        "extreme" | "red" | "红色" => Some(4),
        _ => None,
    }
}

fn evaluate_weather_alert_trigger(
    trigger: &AutomationTrigger,
    ctx: &AutomationEvalContext<'_>,
    city_name: &str,
    op: &str,
) -> (bool, String) {
    let active: Vec<&WeatherAlert> = ctx
        .active_alerts
        .iter()
        .filter(|a| {
            !a.status.eq_ignore_ascii_case("resolved") && !a.status.eq_ignore_ascii_case("expired")
        })
        .collect();
    let count = active.len();
    let needle = trigger
        .value_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let matched = match op {
        "any" => match needle {
            Some(text) => {
                let lower = text.to_ascii_lowercase();
                active.iter().any(|a| {
                    a.severity.to_ascii_lowercase().contains(&lower)
                        || a.event.to_ascii_lowercase().contains(&lower)
                        || a.headline.to_ascii_lowercase().contains(&lower)
                })
            }
            None => count > 0,
        },
        "contains" => match needle {
            Some(text) => {
                let lower = text.to_ascii_lowercase();
                active.iter().any(|a| {
                    a.severity.to_ascii_lowercase().contains(&lower)
                        || a.event.to_ascii_lowercase().contains(&lower)
                        || a.headline.to_ascii_lowercase().contains(&lower)
                })
            }
            None => count > 0,
        },
        "eq" => match needle {
            Some(text) => active.iter().any(|a| {
                a.severity.eq_ignore_ascii_case(text) || a.event.eq_ignore_ascii_case(text)
            }),
            None => {
                if trigger.threshold.is_some() {
                    compare_numeric(count as f64, "eq", trigger.threshold)
                } else {
                    count > 0
                }
            }
        },
        "gt" | "gte" | "lt" | "lte" => {
            if let Some(th) = trigger.threshold {
                compare_numeric(count as f64, op, Some(th))
            } else if let Some(target_rank) = needle.and_then(severity_rank) {
                active.iter().any(|a| {
                    severity_rank(&a.severity)
                        .is_some_and(|r| compare_numeric(r as f64, op, Some(target_rank as f64)))
                })
            } else {
                count > 0
            }
        }
        _ => false,
    };

    let summary = if let Some(top) = active.first() {
        let state = if matched { "已触发" } else { "未触发" };
        format!(
            "{} 当前生效气象预警 {} 条（首要：{} · {}，{}）",
            city_name, count, top.severity, top.event, state
        )
    } else {
        format!("{} 当前生效气象预警 0 条", city_name)
    };

    (matched, summary)
}

fn solar_phase_label(phase: &str) -> &'static str {
    match phase {
        "sunrise" => "日出 (sunrise)",
        "sunset" => "日落 (sunset)",
        "day" => "白天 (day)",
        "night" => "夜间 (night)",
        _ => "未知时段",
    }
}

fn parse_schedule_hour(text: &str) -> Option<u32> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let hour_part = trimmed.split(':').next()?;
    let h = hour_part.parse::<u32>().ok()?;
    if h <= 23 {
        Some(h)
    } else {
        None
    }
}

fn evaluate_time_window(start_hour: Option<u32>, end_hour: Option<u32>, local_hour: u32) -> bool {
    let hour = local_hour % 24;
    let start = start_hour.unwrap_or(0) % 24;
    let end = end_hour.unwrap_or(23) % 24;

    if start <= end {
        hour >= start && hour <= end
    } else {
        // Midnight wraparound (e.g., 22..=6 matches 22, 23, 0, 1, 2, 3, 4, 5, 6)
        hour >= start || hour <= end
    }
}

fn evaluate_weather_state(expected_scene: Option<&str>, ctx: &AutomationEvalContext<'_>) -> bool {
    let Some(raw) = expected_scene.map(str::trim).filter(|s| !s.is_empty()) else {
        return true;
    };
    let normalized = raw.to_ascii_lowercase().replace('_', "-");
    if normalized == "any" {
        return true;
    }
    if normalized == "sunrise" {
        return ctx.solar_phase.trim().eq_ignore_ascii_case("sunrise");
    }
    if normalized == "sunset" {
        return ctx.solar_phase.trim().eq_ignore_ascii_case("sunset");
    }
    if normalized == "night" {
        return !ctx.bundle.current.is_day || ctx.solar_phase.trim().eq_ignore_ascii_case("night");
    }

    let current_scene = weather_scene_from_code(ctx.bundle.current.weather_code);
    if normalized == "storm" {
        return current_scene == "thunderstorm";
    }
    current_scene == normalized
}

fn evaluate_temperature_range(
    min_value: Option<f64>,
    max_value: Option<f64>,
    current_temp: f64,
) -> bool {
    if !current_temp.is_finite() {
        return false;
    }
    let min_ok = min_value
        .filter(|v| v.is_finite())
        .map(|min| current_temp >= min)
        .unwrap_or(true);
    let max_ok = max_value
        .filter(|v| v.is_finite())
        .map(|max| current_temp <= max)
        .unwrap_or(true);
    min_ok && max_ok
}

fn evaluate_single_condition(
    cond: &AutomationCondition,
    ctx: &AutomationEvalContext<'_>,
) -> bool {
    match cond.kind.trim() {
        "time_window" => evaluate_time_window(cond.start_hour, cond.end_hour, ctx.local_hour),
        "city" => cond.city_id.map(|id| id == ctx.city.id).unwrap_or(true),
        "weather_state" => evaluate_weather_state(cond.weather_scene.as_deref(), ctx),
        "temperature_range" => evaluate_temperature_range(
            cond.min_value,
            cond.max_value,
            ctx.bundle.current.temperature_2m,
        ),
        "compound" => {
            let mut results = Vec::new();
            if cond.start_hour.is_some() || cond.end_hour.is_some() {
                results.push(evaluate_time_window(
                    cond.start_hour,
                    cond.end_hour,
                    ctx.local_hour,
                ));
            }
            if cond.city_id.is_some() {
                results.push(cond.city_id == Some(ctx.city.id));
            }
            if cond.weather_scene.is_some() {
                results.push(evaluate_weather_state(cond.weather_scene.as_deref(), ctx));
            }
            if cond.min_value.is_some() || cond.max_value.is_some() {
                results.push(evaluate_temperature_range(
                    cond.min_value,
                    cond.max_value,
                    ctx.bundle.current.temperature_2m,
                ));
            }
            if results.is_empty() {
                true
            } else if cond.logic.trim().eq_ignore_ascii_case("or") {
                results.into_iter().any(|b| b)
            } else {
                results.into_iter().all(|b| b)
            }
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicI32, Ordering};
    use std::sync::Mutex;

    use crate::models::{AirQualityData, CurrentWeather, HourlyForecastPoint};

    fn sample_city(id: i64) -> City {
        City {
            id,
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
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    fn sample_bundle(city: &City) -> WeatherBundle {
        WeatherBundle {
            city: city.clone(),
            timezone: "Asia/Shanghai".to_string(),
            utc_offset_seconds: 28800,
            current: CurrentWeather {
                time: "2026-07-15T14:00".to_string(),
                temperature_2m: 34.5,
                apparent_temperature: 36.0,
                relative_humidity_2m: 58.0,
                precipitation: 0.0,
                rain: 0.0,
                showers: 0.0,
                snowfall: 0.0,
                weather_code: 61, // rain
                cloud_cover: 70.0,
                pressure_msl: 1008.0,
                wind_speed_10m: 38.2,
                wind_direction_10m: 180.0,
                wind_gusts_10m: 52.0,
                visibility: Some(10000.0),
                uv_index: Some(6.0),
                is_day: true,
            },
            hourly: vec![
                HourlyForecastPoint {
                    time: "2026-07-15T13:00".to_string(),
                    temperature_2m: 33.0,
                    apparent_temperature: Some(34.5),
                    precipitation_probability: Some(95.0), // past hour -> should be skipped!
                    precipitation: Some(0.0),
                    weather_code: 1,
                    wind_speed_10m: Some(20.0),
                    wind_direction_10m: Some(180.0),
                    relative_humidity_2m: Some(55.0),
                    uv_index: Some(7.0),
                    visibility: Some(15000.0),
                    is_day: true,
                },
                HourlyForecastPoint {
                    time: "2026-07-15T14:00".to_string(),
                    temperature_2m: 34.5,
                    apparent_temperature: Some(36.0),
                    precipitation_probability: Some(25.0),
                    precipitation: Some(0.0),
                    weather_code: 61,
                    wind_speed_10m: Some(38.2),
                    wind_direction_10m: Some(180.0),
                    relative_humidity_2m: Some(58.0),
                    uv_index: Some(6.0),
                    visibility: Some(10000.0),
                    is_day: true,
                },
                HourlyForecastPoint {
                    time: "2026-07-15T15:00".to_string(),
                    temperature_2m: 34.0,
                    apparent_temperature: Some(35.5),
                    precipitation_probability: Some(75.0),
                    precipitation: Some(2.4),
                    weather_code: 63,
                    wind_speed_10m: Some(35.0),
                    wind_direction_10m: Some(180.0),
                    relative_humidity_2m: Some(65.0),
                    uv_index: Some(4.0),
                    visibility: Some(8000.0),
                    is_day: true,
                },
                HourlyForecastPoint {
                    time: "2026-07-15T16:00".to_string(),
                    temperature_2m: 31.0,
                    apparent_temperature: Some(32.0),
                    precipitation_probability: Some(40.0),
                    precipitation: Some(0.5),
                    weather_code: 61,
                    wind_speed_10m: Some(25.0),
                    wind_direction_10m: Some(190.0),
                    relative_humidity_2m: Some(70.0),
                    uv_index: Some(2.0),
                    visibility: Some(9000.0),
                    is_day: true,
                },
            ],
            daily: vec![],
            air_quality: Some(AirQualityData {
                time: "2026-07-15T14:00".to_string(),
                european_aqi: Some(82.0),
                us_aqi: Some(165.0),
                pm2_5: Some(82.0),
                pm10: Some(120.0),
                carbon_monoxide: None,
                nitrogen_dioxide: None,
                ozone: None,
                uv_index: Some(6.0),
                data_source: "open_meteo_air_quality".to_string(),
            }),
            data_source: "open_meteo_forecast".to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: "2026-07-15T06:00:00Z".to_string(),
            warning_message: None,
        }
    }

    fn sample_alert(city_id: i64, severity: &str, event: &str) -> WeatherAlert {
        WeatherAlert {
            id: 1,
            alert_uid: "alert-1".to_string(),
            city_id,
            provider: "nws".to_string(),
            severity: severity.to_string(),
            urgency: "Immediate".to_string(),
            certainty: "Observed".to_string(),
            event: event.to_string(),
            headline: format!("{} - {}", severity, event),
            description: "Strong storm approaching".to_string(),
            instruction: Some("Stay indoors".to_string()),
            area_desc: "Beijing".to_string(),
            effective_at: None,
            onset_at: None,
            expires_at: None,
            ends_at: None,
            source_url: None,
            status: "active".to_string(),
            notified_at: None,
            fetched_at: "2026-07-15T06:00:00Z".to_string(),
        }
    }

    fn sample_action(kind: &str) -> AutomationAction {
        AutomationAction {
            kind: kind.to_string(),
            title: Some("天气提醒".to_string()),
            message: Some("请注意防范".to_string()),
            theme_slug: None,
            sound_kind: None,
        }
    }

    fn sample_rule_input(action_kind: &str) -> AutomationRuleInput {
        AutomationRuleInput {
            id: None,
            name: "高温防暑提醒".to_string(),
            description: "气温高于33度时弹出通知".to_string(),
            enabled: true,
            trigger: AutomationTrigger {
                kind: "temperature".to_string(),
                operator: "gt".to_string(),
                threshold: Some(33.0),
                value_text: None,
            },
            conditions: vec![],
            actions: vec![sample_action(action_kind)],
            cooldown_minutes: 60,
            max_retries: 2,
        }
    }

    fn sample_rule(actions: Vec<AutomationAction>, max_retries: i32) -> AutomationRule {
        AutomationRule {
            id: 42,
            name: "高温预警联动".to_string(),
            description: "高温联动提醒".to_string(),
            schema_version: "2.0".to_string(),
            rule_version: 3,
            enabled: true,
            trigger: AutomationTrigger {
                kind: "temperature".to_string(),
                operator: "gt".to_string(),
                threshold: Some(33.0),
                value_text: None,
            },
            conditions: vec![],
            actions,
            cooldown_minutes: 30,
            max_retries,
            last_triggered_at: None,
            created_at: "2026-07-01T00:00:00Z".to_string(),
            updated_at: "2026-07-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn test_validate_rule_input_strictly_rejects_shell_powershell_cmd_actions() {
        for forbidden in [
            "shell",
            "powershell",
            "PowerShell",
            "cmd",
            "CMD",
            "exec",
            "script",
            "bash",
            "pwsh",
            "run_command",
            "",
        ] {
            let input = sample_rule_input(forbidden);
            let err = validate_rule_input(&input)
                .expect_err(&format!("forbidden action '{}' must be rejected", forbidden));
            match err {
                AppError::Validation(msg) => {
                    assert_eq!(msg, SECURITY_REJECT_ACTION_MSG);
                }
                other => panic!("expected AppError::Validation, got {:?}", other),
            }
        }

        // All 5 allowlisted actions must pass validation
        for allowed in ALLOWED_ACTIONS {
            let input = sample_rule_input(allowed);
            assert!(
                validate_rule_input(&input).is_ok(),
                "allowlisted action '{}' should pass",
                allowed
            );
        }
    }

    #[test]
    fn test_validate_rule_input_structural_bounds() {
        let mut empty_name = sample_rule_input("windows_notification");
        empty_name.name = "   ".to_string();
        assert!(matches!(
            validate_rule_input(&empty_name),
            Err(AppError::Validation(_))
        ));

        let mut no_actions = sample_rule_input("windows_notification");
        no_actions.actions.clear();
        assert!(matches!(
            validate_rule_input(&no_actions),
            Err(AppError::Validation(_))
        ));

        let mut neg_cooldown = sample_rule_input("windows_notification");
        neg_cooldown.cooldown_minutes = -1;
        assert!(matches!(
            validate_rule_input(&neg_cooldown),
            Err(AppError::Validation(_))
        ));

        let mut too_many_retries = sample_rule_input("windows_notification");
        too_many_retries.max_retries = 6;
        assert!(matches!(
            validate_rule_input(&too_many_retries),
            Err(AppError::Validation(_))
        ));

        let mut neg_retries = sample_rule_input("windows_notification");
        neg_retries.max_retries = -1;
        assert!(matches!(
            validate_rule_input(&neg_retries),
            Err(AppError::Validation(_))
        ));

        let mut bad_trigger = sample_rule_input("windows_notification");
        bad_trigger.trigger.kind = "arbitrary_webhook".to_string();
        assert!(matches!(
            validate_rule_input(&bad_trigger),
            Err(AppError::Validation(_))
        ));
    }

    #[test]
    fn test_evaluate_all_seven_triggers() {
        let city = sample_city(1);
        let bundle = sample_bundle(&city);
        let alerts = vec![sample_alert(1, "Severe", "Thunderstorm Warning")];
        let ctx = AutomationEvalContext {
            city: &city,
            bundle: &bundle,
            active_alerts: &alerts,
            solar_phase: "sunset",
            local_hour: 18,
            event_id: Some("evt-001"),
        };

        // 1. temperature (34.5 > 33.0)
        let (ok, summary) = evaluate_trigger(
            &AutomationTrigger {
                kind: "temperature".to_string(),
                operator: "gt".to_string(),
                threshold: Some(33.0),
                value_text: None,
            },
            &ctx,
        );
        assert!(ok);
        assert!(summary.contains("34.5°C"));

        // 2. precipitation_probability (next 6h max is 75%, skipping past 13:00 95%)
        let (ok_70, summary_70) = evaluate_trigger(
            &AutomationTrigger {
                kind: "precipitation_probability".to_string(),
                operator: "gte".to_string(),
                threshold: Some(70.0),
                value_text: None,
            },
            &ctx,
        );
        assert!(ok_70);
        assert!(summary_70.contains("75%"));

        let (ok_80, _) = evaluate_trigger(
            &AutomationTrigger {
                kind: "precipitation_probability".to_string(),
                operator: "gte".to_string(),
                threshold: Some(80.0),
                value_text: None,
            },
            &ctx,
        );
        assert!(!ok_80, "past hour 95% must not leak into next-6h window");

        // 3. wind_speed (38.2 >= 35.0)
        let (ok_wind, summary_wind) = evaluate_trigger(
            &AutomationTrigger {
                kind: "wind_speed".to_string(),
                operator: "gte".to_string(),
                threshold: Some(35.0),
                value_text: None,
            },
            &ctx,
        );
        assert!(ok_wind);
        assert!(summary_wind.contains("38.2 km/h"));

        // 4. weather_alert (contains "thunderstorm" and any count > 0)
        let (ok_alert, summary_alert) = evaluate_trigger(
            &AutomationTrigger {
                kind: "weather_alert".to_string(),
                operator: "contains".to_string(),
                threshold: None,
                value_text: Some("Thunderstorm".to_string()),
            },
            &ctx,
        );
        assert!(ok_alert);
        assert!(summary_alert.contains("Thunderstorm Warning"));

        let (ok_alert_miss, _) = evaluate_trigger(
            &AutomationTrigger {
                kind: "weather_alert".to_string(),
                operator: "contains".to_string(),
                threshold: None,
                value_text: Some("Blizzard".to_string()),
            },
            &ctx,
        );
        assert!(!ok_alert_miss);

        // 5. air_quality (US AQI 165 > 150)
        let (ok_aqi, summary_aqi) = evaluate_trigger(
            &AutomationTrigger {
                kind: "air_quality".to_string(),
                operator: "gt".to_string(),
                threshold: Some(150.0),
                value_text: None,
            },
            &ctx,
        );
        assert!(ok_aqi);
        assert!(summary_aqi.contains("165"));

        // 6. sunrise_sunset (ctx.solar_phase == "sunset")
        let (ok_sun, summary_sun) = evaluate_trigger(
            &AutomationTrigger {
                kind: "sunrise_sunset".to_string(),
                operator: "eq".to_string(),
                threshold: None,
                value_text: Some("sunset".to_string()),
            },
            &ctx,
        );
        assert!(ok_sun);
        assert!(summary_sun.contains("日落"));

        let (ok_sunrise, _) = evaluate_trigger(
            &AutomationTrigger {
                kind: "sunrise_sunset".to_string(),
                operator: "eq".to_string(),
                threshold: None,
                value_text: Some("sunrise".to_string()),
            },
            &ctx,
        );
        assert!(!ok_sunrise);

        // 7. schedule (local_hour == 18)
        let (ok_sched, summary_sched) = evaluate_trigger(
            &AutomationTrigger {
                kind: "schedule".to_string(),
                operator: "eq".to_string(),
                threshold: Some(18.0),
                value_text: None,
            },
            &ctx,
        );
        assert!(ok_sched);
        assert!(summary_sched.contains("18:00"));

        let (ok_sched_any, _) = evaluate_trigger(
            &AutomationTrigger {
                kind: "schedule".to_string(),
                operator: "any".to_string(),
                threshold: None,
                value_text: None,
            },
            &ctx,
        );
        assert!(ok_sched_any);
    }

    #[test]
    fn test_evaluate_conditions_and_or_and_midnight_wraparound() {
        let city = sample_city(7);
        let bundle = sample_bundle(&city);

        // Empty conditions -> true
        let ctx_night = AutomationEvalContext {
            city: &city,
            bundle: &bundle,
            active_alerts: &[],
            solar_phase: "night",
            local_hour: 2,
            event_id: None,
        };
        assert!(evaluate_conditions(&[], &ctx_night));

        // Midnight wraparound time_window (22..=6): hour 2 should match, hour 14 should not
        let wrap_cond = AutomationCondition {
            kind: "time_window".to_string(),
            logic: "and".to_string(),
            city_id: None,
            start_hour: Some(22),
            end_hour: Some(6),
            min_value: None,
            max_value: None,
            weather_scene: None,
        };
        assert!(evaluate_conditions(std::slice::from_ref(&wrap_cond), &ctx_night));

        let ctx_day = AutomationEvalContext {
            city: &city,
            bundle: &bundle,
            active_alerts: &[],
            solar_phase: "day",
            local_hour: 14,
            event_id: None,
        };
        assert!(!evaluate_conditions(std::slice::from_ref(&wrap_cond), &ctx_day));

        // Compound AND: city == 7 AND weather_state == "rain" AND temperature_range 30..=40
        let and_conditions = vec![
            AutomationCondition {
                kind: "city".to_string(),
                logic: "and".to_string(),
                city_id: Some(7),
                start_hour: None,
                end_hour: None,
                min_value: None,
                max_value: None,
                weather_scene: None,
            },
            AutomationCondition {
                kind: "weather_state".to_string(),
                logic: "and".to_string(),
                city_id: None,
                start_hour: None,
                end_hour: None,
                min_value: None,
                max_value: None,
                weather_scene: Some("rain".to_string()),
            },
            AutomationCondition {
                kind: "temperature_range".to_string(),
                logic: "and".to_string(),
                city_id: None,
                start_hour: None,
                end_hour: None,
                min_value: Some(30.0),
                max_value: Some(40.0),
                weather_scene: None,
            },
        ];
        assert!(evaluate_conditions(&and_conditions, &ctx_day));

        // Compound OR: time_window fails (hour 14 not in 22..=6) OR city == 7 passes -> true
        let or_conditions = vec![
            wrap_cond,
            AutomationCondition {
                kind: "city".to_string(),
                logic: "or".to_string(),
                city_id: Some(7),
                start_hour: None,
                end_hour: None,
                min_value: None,
                max_value: None,
                weather_scene: None,
            },
        ];
        assert!(evaluate_conditions(&or_conditions, &ctx_day));
    }

    struct MockExecutor {
        fail_times: i32,
        calls: AtomicI32,
        invoked_kinds: Mutex<Vec<String>>,
    }

    impl MockExecutor {
        fn new(fail_times: i32) -> Self {
            Self {
                fail_times,
                calls: AtomicI32::new(0),
                invoked_kinds: Mutex::new(Vec::new()),
            }
        }
    }

    impl AutomationActionExecutor for MockExecutor {
        fn execute_action(
            &self,
            action: &AutomationAction,
            _rule: &AutomationRule,
            _ctx: &AutomationEvalContext<'_>,
        ) -> AppResult<String> {
            let n = self.calls.fetch_add(1, Ordering::SeqCst) + 1;
            self.invoked_kinds
                .lock()
                .unwrap()
                .push(action.kind.clone());
            if n <= self.fail_times {
                Err(AppError::ExternalService(format!("临时故障 #{}", n)))
            } else {
                Ok(format!("已成功执行（第 {} 次尝试）", n))
            }
        }
    }

    #[test]
    fn test_cooldown_deduplication_skips_with_zero_side_effects() {
        let city = sample_city(10);
        let bundle = sample_bundle(&city);
        let ctx = AutomationEvalContext {
            city: &city,
            bundle: &bundle,
            active_alerts: &[],
            solar_phase: "day",
            local_hour: 14,
            event_id: Some("evt-cooldown"),
        };
        let rule = sample_rule(vec![sample_action("windows_notification")], 2);
        assert_eq!(
            compute_dedup_key(&rule, 10),
            "rule:42:v3:city:10:trigger:temperature"
        );

        let executor = MockExecutor::new(0);
        let exec = execute_rule_with_retry(&rule, &ctx, false, true, &executor);
        assert_eq!(exec.status, "skipped_cooldown");
        assert_eq!(exec.attempt, 0);
        assert!(exec.actions_executed.is_empty());
        assert_eq!(executor.calls.load(Ordering::SeqCst), 0);

        // Explicit test execution must bypass cooldown
        let test_exec = execute_rule_with_retry(&rule, &ctx, true, true, &executor);
        assert_eq!(test_exec.status, "success");
        assert!(test_exec.is_test);
        assert_eq!(test_exec.attempt, 1);
        assert_eq!(executor.calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn test_retry_recovery_and_exhausted_failure() {
        let city = sample_city(2);
        let bundle = sample_bundle(&city);
        let ctx = AutomationEvalContext {
            city: &city,
            bundle: &bundle,
            active_alerts: &[],
            solar_phase: "day",
            local_hour: 14,
            event_id: Some("evt-retry"),
        };

        // Fail once, succeed on attempt 2 -> retried_success
        let rule = sample_rule(vec![sample_action("play_alert_sound")], 2);
        let flaky_exec = MockExecutor::new(1);
        let res = execute_rule_with_retry(&rule, &ctx, false, false, &flaky_exec);
        assert_eq!(res.status, "retried_success");
        assert_eq!(res.attempt, 2);
        assert_eq!(res.actions_executed.len(), 1);
        assert!(res.error_message.is_none());
        assert_eq!(flaky_exec.calls.load(Ordering::SeqCst), 2);

        // Fail 3 times with max_retries = 2 (3 total attempts) -> failed
        let dead_exec = MockExecutor::new(5);
        let failed = execute_rule_with_retry(&rule, &ctx, false, false, &dead_exec);
        assert_eq!(failed.status, "failed");
        assert_eq!(failed.attempt, 3);
        assert!(failed.actions_executed.is_empty());
        assert!(failed.error_message.is_some());
        assert_eq!(dead_exec.calls.load(Ordering::SeqCst), 3);

        // Defense-in-depth: tampered rule with powershell action is blocked before executor runs
        let tampered_rule = sample_rule(vec![sample_action("powershell")], 2);
        let guard_exec = MockExecutor::new(0);
        let blocked = execute_rule_with_retry(&tampered_rule, &ctx, false, false, &guard_exec);
        assert_eq!(blocked.status, "failed");
        assert_eq!(
            blocked.error_message.as_deref(),
            Some(SECURITY_REJECT_ACTION_MSG)
        );
        assert_eq!(guard_exec.calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn test_is_rule_in_cooldown() {
        let now = Utc::now();
        let mut rule = sample_rule(vec![sample_action("expand_widget")], 1);
        rule.cooldown_minutes = 30;
        rule.last_triggered_at = Some((now - Duration::minutes(10)).to_rfc3339());
        assert!(is_rule_in_cooldown(&rule, now));

        rule.last_triggered_at = Some((now - Duration::minutes(31)).to_rfc3339());
        assert!(!is_rule_in_cooldown(&rule, now));

        rule.cooldown_minutes = 0;
        rule.last_triggered_at = Some(now.to_rfc3339());
        assert!(!is_rule_in_cooldown(&rule, now));
    }
}
