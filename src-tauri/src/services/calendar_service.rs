use std::time::Duration;

use chrono::{
    DateTime, Datelike, Duration as ChronoDuration, FixedOffset, LocalResult, NaiveDate,
    NaiveDateTime, SecondsFormat, TimeZone, Timelike, Utc,
};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::{
    CalendarEventItem, CalendarSource, CalendarWeatherLink, DailyForecastPoint,
    HourlyForecastPoint, WeatherBundle,
};

pub const CALENDAR_USER_AGENT: &str = "WeatherDesktop/2.0.0";
pub const CALENDAR_REQUEST_TIMEOUT_SECS: u64 = 12;
pub const MAX_ICS_PAYLOAD_BYTES: usize = 10 * 1024 * 1024;
pub const DEFAULT_WEATHER_DATA_SOURCE: &str = "open_meteo_forecast";

pub const INVALID_ICS_ERROR: &str = "无效的 ICS 日历格式：未检测到 VCALENDAR / VEVENT 结构";
pub const REVOKED_SOURCE_ERROR: &str = "该日历源授权已撤销，请重新配置只读订阅链接后再同步。";
pub const OUT_OF_FORECAST_WINDOW_SUMMARY: &str = "超出 16 天可靠预报窗口，暂无法评估具体天气风险";

/// A single parsed RFC 5545 `VEVENT` ready to be persisted into SQLite `calendar_events`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedIcsEvent {
    pub external_uid: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub start_at: String,
    pub end_at: String,
    pub timezone: String,
    pub all_day: bool,
}

/// Read-only external calendar sync and weather-linking service.
#[derive(Debug, Clone)]
pub struct CalendarService {
    client: reqwest::Client,
}

impl Default for CalendarService {
    fn default() -> Self {
        Self::new()
    }
}

impl CalendarService {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(CALENDAR_REQUEST_TIMEOUT_SECS))
            .user_agent(CALENDAR_USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { client }
    }

    /// Fetches a read-only external ICS feed (standard ICS URL, Outlook published read-only `.ics`,
    /// or Google Calendar private read-only `.ics` address).
    ///
    /// Enforces least-privilege read-only access (`access_scope == "read_only"`) and rejects
    /// revoked calendar sources before any network request is made.
    pub async fn fetch_remote_ics(&self, source: &CalendarSource) -> AppResult<String> {
        let validated_url = validate_source_for_sync(source)?;

        let response = self
            .client
            .get(&validated_url)
            .header(
                reqwest::header::ACCEPT,
                "text/calendar, text/plain;q=0.9, */*;q=0.5",
            )
            .send()
            .await?;

        let status = response.status();
        if !status.is_success() {
            let msg = match status.as_u16() {
                401 | 403 => format!(
                    "外部日历源拒绝访问（HTTP {}），订阅链接可能已失效或被撤销，请重新生成只读 ICS 链接。",
                    status.as_u16()
                ),
                404 => "未找到该外部日历订阅地址（HTTP 404），请检查只读 ICS 链接是否正确。"
                    .to_string(),
                code => format!("拉取外部日历订阅失败，远端返回异常状态码 HTTP {}", code),
            };
            return Err(AppError::ExternalService(msg));
        }

        if let Some(content_len) = response.content_length() {
            if content_len > MAX_ICS_PAYLOAD_BYTES as u64 {
                return Err(AppError::Validation(format!(
                    "外部日历文件体积超过限制（最大支持 {} MB），已中止下载。",
                    MAX_ICS_PAYLOAD_BYTES / (1024 * 1024)
                )));
            }
        }

        let bytes = response.bytes().await?;
        if bytes.len() > MAX_ICS_PAYLOAD_BYTES {
            return Err(AppError::Validation(format!(
                "外部日历文件体积超过限制（最大支持 {} MB），已中止下载。",
                MAX_ICS_PAYLOAD_BYTES / (1024 * 1024)
            )));
        }

        let body = String::from_utf8_lossy(&bytes).into_owned();
        if body.trim().is_empty() {
            return Err(AppError::ExternalService(
                "外部日历源返回了空内容，未获取到有效的 ICS 日程数据。".to_string(),
            ));
        }

        Ok(body)
    }
}

/// Validates a `CalendarSource` against read-only least-privilege policy and returns the normalized
/// HTTP(S) subscription URL when valid.
pub fn validate_source_for_sync(source: &CalendarSource) -> AppResult<String> {
    if source.access_scope.trim() != "read_only" {
        return Err(AppError::Validation(format!(
            "安全策略限制：外部日历连接仅允许只读权限 (read_only)，已拒绝不安全的权限范围 \"{}\"。",
            source.access_scope.trim()
        )));
    }

    if source.auth_status.trim().eq_ignore_ascii_case("revoked") {
        return Err(AppError::Validation(REVOKED_SOURCE_ERROR.to_string()));
    }

    let provider = source.provider.trim().to_ascii_lowercase();
    if provider == "local" {
        return Err(AppError::Validation(
            "本地日历源无需远程同步，请直接在本地添加或编辑日程。".to_string(),
        ));
    }

    validate_source_url(&provider, source.source_url.as_deref())
}

/// Validates an external calendar subscription URL for `ics` / `outlook` / `google` providers.
pub fn validate_source_url(provider: &str, source_url: Option<&str>) -> AppResult<String> {
    let provider_norm = provider.trim().to_ascii_lowercase();
    let trimmed = source_url.map(str::trim).unwrap_or("");

    if trimmed.is_empty() {
        let guidance = match provider_norm.as_str() {
            "outlook" => {
                "尚未配置 Outlook 只读订阅链接。请在 Outlook 网页版「设置 → 日历 → 共享日历 → 发布日历」中创建只读 ICS (.ics) 订阅链接并粘贴到此处。为坚持最小权限与隐私保护，Weather 默认仅采用零写入的只读 ICS 订阅方式，不申请侵入式的 OAuth 日历写入权限。"
            }
            "google" => {
                "尚未配置 Google 日历只读订阅链接。请在 Google 日历「设置 → 集成日历」中复制「iCal 格式的私密地址 (.ics)」并粘贴到此处。为坚持最小权限与隐私保护，Weather 默认仅采用零写入的只读 ICS 订阅方式，不申请侵入式的 OAuth 日历写入权限。"
            }
            _ => {
                "尚未配置外部日历只读订阅链接（需以 http:// 或 https:// 开头）。为坚持最小权限与隐私保护，Weather 默认仅支持零写入的只读 ICS 订阅，不申请侵入式的外部日历写入权限。"
            }
        };
        return Err(AppError::Validation(guidance.to_string()));
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("webcal://") || lower.starts_with("webcals://") {
        return Err(AppError::Validation(
            "订阅链接必须以 http:// 或 https:// 开头（请将 webcal:// 替换为 https:// 后重试）。"
                .to_string(),
        ));
    }

    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err(AppError::Validation(
            "外部日历订阅链接无效：仅支持以 http:// 或 https:// 开头的只读 ICS 订阅地址。"
                .to_string(),
        ));
    }

    let parsed = reqwest::Url::parse(trimmed).map_err(|_| {
        AppError::Validation("外部日历订阅链接格式无效，请检查 URL 是否完整正确。".to_string())
    })?;

    if parsed.host_str().map(str::trim).unwrap_or("").is_empty() {
        return Err(AppError::Validation(
            "外部日历订阅链接缺少有效主机名，请检查 URL。".to_string(),
        ));
    }

    Ok(trimmed.to_string())
}

// ============================================================================
// RFC 5545 ICS Parser
// ============================================================================

type IcsParams = Vec<(String, String)>;

struct ContentLine<'a> {
    name: String,
    params: IcsParams,
    value: &'a str,
}

#[derive(Debug, Clone)]
struct RawEventDraft {
    uid: Option<String>,
    summary: Option<String>,
    description: Option<String>,
    location: Option<String>,
    dtstart: Option<(String, IcsParams)>,
    dtend: Option<(String, IcsParams)>,
    duration: Option<String>,
}

impl RawEventDraft {
    fn new() -> Self {
        Self {
            uid: None,
            summary: None,
            description: None,
            location: None,
            dtstart: None,
            dtend: None,
            duration: None,
        }
    }
}

#[derive(Debug, Clone)]
enum ParsedDateTimeKind {
    Utc(DateTime<Utc>),
    Zoned(DateTime<Tz>),
    Naive(NaiveDateTime),
    AllDay(NaiveDate),
}

#[derive(Debug, Clone)]
struct ParsedIcsDateTime {
    iso_string: String,
    timezone: String,
    all_day: bool,
    kind: ParsedDateTimeKind,
}

/// Parses RFC 5545 ICS calendar text into structured events and non-fatal human-readable warnings.
///
/// - Unfolds RFC 5545 folded lines (`\r\n `, `\r\n\t`, `\n `, `\n\t`).
/// - Validates presence of `VCALENDAR` / `VEVENT` structure.
/// - Handles UTC (`Z`), IANA & Windows `TZID` (with DST), `VALUE=DATE` all-day dates, and `DURATION`.
/// - Gracefully skips individual malformed `VEVENT` blocks while recording warnings (never panics).
pub fn parse_ics(ics_text: &str) -> AppResult<(Vec<ParsedIcsEvent>, Vec<String>)> {
    if ics_text.trim().is_empty() {
        return Err(AppError::Validation(INVALID_ICS_ERROR.to_string()));
    }

    let lines = unfold_ics_lines(ics_text);
    let mut stack: Vec<String> = Vec::new();
    let mut has_vcalendar = false;
    let mut has_end_vcalendar = false;
    let mut has_vevent = false;
    let mut calendar_tz: Option<Tz> = None;

    let mut current_event: Option<RawEventDraft> = None;
    let mut events: Vec<ParsedIcsEvent> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut event_index: usize = 0;

    for raw_line in lines {
        let line = raw_line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }

        let Some(ContentLine {
            name: prop_name,
            params,
            value,
        }) = split_content_line(line)
        else {
            if stack.last().map(String::as_str) == Some("VEVENT") {
                warnings.push(format!(
                    "忽略无法解析的 ICS 属性行：{}",
                    truncate_preview(line, 64)
                ));
            }
            continue;
        };

        if prop_name == "BEGIN" {
            let component = value.trim().to_ascii_uppercase();
            if component == "VCALENDAR" {
                has_vcalendar = true;
            } else if component == "VEVENT" {
                has_vevent = true;
                event_index += 1;
                if current_event.is_some() {
                    warnings.push(format!(
                        "检测到未正常闭合的 VEVENT（第 {} 条前），已自动重置解析状态。",
                        event_index
                    ));
                }
                current_event = Some(RawEventDraft::new());
            }
            stack.push(component);
            continue;
        }

        if prop_name == "END" {
            let component = value.trim().to_ascii_uppercase();
            if component == "VCALENDAR" {
                has_end_vcalendar = true;
            }
            if component == "VEVENT" {
                if let Some(draft) = current_event.take() {
                    if let Some(evt) =
                        finalize_event_draft(draft, event_index, calendar_tz, &mut warnings)
                    {
                        events.push(evt);
                    }
                }
            }
            if let Some(pos) = stack.iter().rposition(|c| c == &component) {
                stack.truncate(pos);
            }
            continue;
        }

        let active_component = stack.last().map(String::as_str);
        match active_component {
            Some("VCALENDAR") => {
                if prop_name == "X-WR-TIMEZONE" {
                    let raw_tz = unescape_ics_text(value.trim());
                    if let Some(tz) = resolve_iana_tz(&raw_tz) {
                        calendar_tz = Some(tz);
                    }
                }
            }
            Some("VEVENT") => {
                if let Some(draft) = current_event.as_mut() {
                    match prop_name.as_str() {
                        "UID" => {
                            let v = value.trim();
                            if !v.is_empty() {
                                draft.uid = Some(v.to_string());
                            }
                        }
                        "SUMMARY" => {
                            draft.summary = Some(unescape_ics_text(value));
                        }
                        "DESCRIPTION" => {
                            draft.description = Some(unescape_ics_text(value));
                        }
                        "LOCATION" => {
                            draft.location = Some(unescape_ics_text(value));
                        }
                        "DTSTART" => {
                            draft.dtstart = Some((value.trim().to_string(), params));
                        }
                        "DTEND" => {
                            draft.dtend = Some((value.trim().to_string(), params));
                        }
                        "DURATION" => {
                            let v = value.trim();
                            if !v.is_empty() {
                                draft.duration = Some(v.to_string());
                            }
                        }
                        _ => {}
                    }
                }
            }
            // Ignore nested sub-components (e.g., VALARM inside VEVENT, STANDARD/DAYLIGHT inside VTIMEZONE)
            _ => {}
        }
    }

    if current_event.is_some() {
        warnings.push(format!(
            "第 {} 条 VEVENT 缺少 END:VEVENT 结束标记，已跳过该不完整日程。",
            event_index
        ));
    }

    if !has_vcalendar || (!has_vevent && !has_end_vcalendar) {
        return Err(AppError::Validation(INVALID_ICS_ERROR.to_string()));
    }

    if has_vcalendar && !has_end_vcalendar {
        warnings.push("ICS 文件缺少 END:VCALENDAR 结束标记，已尽力解析已读取的日程。".to_string());
    }

    Ok((events, warnings))
}

fn unfold_ics_lines(ics_text: &str) -> Vec<String> {
    let cleaned = ics_text.strip_prefix('\u{FEFF}').unwrap_or(ics_text);
    let normalized = cleaned.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<String> = Vec::new();

    for raw_line in normalized.split('\n') {
        if let Some(rest) = raw_line
            .strip_prefix(' ')
            .or_else(|| raw_line.strip_prefix('\t'))
        {
            if let Some(prev) = lines.last_mut() {
                prev.push_str(rest);
            } else {
                lines.push(rest.to_string());
            }
        } else {
            lines.push(raw_line.to_string());
        }
    }

    lines
}

fn split_content_line(line: &str) -> Option<ContentLine<'_>> {
    let mut in_quotes = false;
    let mut colon_idx = None;
    for (idx, ch) in line.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            ':' if !in_quotes => {
                colon_idx = Some(idx);
                break;
            }
            _ => {}
        }
    }

    let idx = colon_idx?;
    let left = &line[..idx];
    let value = &line[idx + 1..];

    let mut segments = Vec::new();
    let mut seg_start = 0;
    in_quotes = false;
    for (i, ch) in left.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            ';' if !in_quotes => {
                segments.push(&left[seg_start..i]);
                seg_start = i + 1;
            }
            _ => {}
        }
    }
    segments.push(&left[seg_start..]);

    let prop_name = segments.first()?.trim().to_ascii_uppercase();
    if prop_name.is_empty() {
        return None;
    }

    let mut params = Vec::new();
    for raw_param in segments.into_iter().skip(1) {
        if let Some((key, val)) = raw_param.split_once('=') {
            let k = key.trim().to_ascii_uppercase();
            let v = val.trim().trim_matches('"').to_string();
            if !k.is_empty() {
                params.push((k, v));
            }
        }
    }

    Some(ContentLine {
        name: prop_name,
        params,
        value,
    })
}

fn unescape_ics_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn finalize_event_draft(
    draft: RawEventDraft,
    event_index: usize,
    calendar_tz: Option<Tz>,
    warnings: &mut Vec<String>,
) -> Option<ParsedIcsEvent> {
    let title = draft
        .summary
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("未命名日程")
        .to_string();

    let description = draft
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let location = draft
        .location
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let Some((start_val, start_params)) = draft.dtstart else {
        warnings.push(format!(
            "已跳过第 {} 条日程「{}」：缺少 DTSTART 开始时间。",
            event_index, title
        ));
        return None;
    };

    let start = match parse_ics_datetime(&start_val, &start_params, calendar_tz, &title, warnings) {
        Some(dt) => dt,
        None => {
            warnings.push(format!(
                "已跳过第 {} 条日程「{}」：无法解析 DTSTART 时间 \"{}\"。",
                event_index, title, start_val
            ));
            return None;
        }
    };

    let end_at = if let Some((end_val, end_params)) = draft.dtend {
        match parse_ics_datetime(&end_val, &end_params, calendar_tz, &title, warnings) {
            Some(end_dt) => end_dt.iso_string,
            None => {
                warnings.push(format!(
                    "第 {} 条日程「{}」的 DTEND 时间 \"{}\" 无法解析，已回退为默认结束时间。",
                    event_index, title, end_val
                ));
                default_end_iso(&start)
            }
        }
    } else if let Some(dur_str) = draft.duration.as_deref() {
        match parse_ics_duration(dur_str) {
            Some(delta) => apply_duration_to_start(&start, delta),
            None => {
                warnings.push(format!(
                    "第 {} 条日程「{}」的 DURATION \"{}\" 无法解析，已回退为默认结束时间。",
                    event_index, title, dur_str
                ));
                default_end_iso(&start)
            }
        }
    } else {
        default_end_iso(&start)
    };

    let external_uid = match draft.uid.filter(|u| !u.trim().is_empty()) {
        Some(uid) => uid,
        None => {
            let generated = deterministic_event_uid(
                &title,
                &start.iso_string,
                &end_at,
                location.as_deref().unwrap_or(""),
            );
            warnings.push(format!(
                "第 {} 条日程「{}」缺少 UID，已自动生成确定性标识 {}。",
                event_index, title, generated
            ));
            generated
        }
    };

    Some(ParsedIcsEvent {
        external_uid,
        title,
        description,
        location,
        start_at: start.iso_string,
        end_at,
        timezone: start.timezone,
        all_day: start.all_day,
    })
}

fn parse_ics_datetime(
    raw_value: &str,
    params: &[(String, String)],
    calendar_tz: Option<Tz>,
    event_title: &str,
    warnings: &mut Vec<String>,
) -> Option<ParsedIcsDateTime> {
    let value = raw_value.trim();
    if value.is_empty() {
        return None;
    }

    let value_type = find_param(params, "VALUE").map(|v| v.to_ascii_uppercase());
    let tzid_param = find_param(params, "TZID").map(str::trim).filter(|s| !s.is_empty());

    // 1. All-day date: VALUE=DATE or bare YYYYMMDD / YYYY-MM-DD
    let is_date_only = value_type.as_deref() == Some("DATE")
        || (value.len() == 8 && value.bytes().all(|b| b.is_ascii_digit()))
        || (value.len() == 10 && NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok());

    if is_date_only {
        let date = NaiveDate::parse_from_str(value, "%Y%m%d")
            .or_else(|_| NaiveDate::parse_from_str(value, "%Y-%m-%d"))
            .ok()?;
        return Some(ParsedIcsDateTime {
            iso_string: format!("{}T00:00:00Z", date.format("%Y-%m-%d")),
            timezone: "UTC".to_string(),
            all_day: true,
            kind: ParsedDateTimeKind::AllDay(date),
        });
    }

    // 2. UTC datetime ending with Z/z
    if let Some(without_z) = value.strip_suffix('Z').or_else(|| value.strip_suffix('z')) {
        let ndt = parse_naive_ics_datetime(without_z)?;
        let utc_dt = DateTime::<Utc>::from_naive_utc_and_offset(ndt, Utc);
        return Some(ParsedIcsDateTime {
            iso_string: utc_dt.to_rfc3339_opts(SecondsFormat::Secs, true),
            timezone: "UTC".to_string(),
            all_day: false,
            kind: ParsedDateTimeKind::Utc(utc_dt),
        });
    }

    // 3. Already full RFC3339 with explicit numeric offset (non-standard but occasionally seen)
    if let Ok(fixed_dt) = DateTime::parse_from_rfc3339(value) {
        let tz_label = tzid_param
            .and_then(resolve_iana_tz)
            .map(|tz| tz.name().to_string())
            .or_else(|| tzid_param.map(ToOwned::to_owned))
            .unwrap_or_else(|| "UTC".to_string());
        let utc_dt = fixed_dt.with_timezone(&Utc);
        return Some(ParsedIcsDateTime {
            iso_string: fixed_dt.to_rfc3339_opts(SecondsFormat::Secs, true),
            timezone: tz_label,
            all_day: false,
            kind: ParsedDateTimeKind::Utc(utc_dt),
        });
    }

    // 4. Local datetime with TZID or calendar-level X-WR-TIMEZONE or floating local time
    let ndt = parse_naive_ics_datetime(value)?;

    if let Some(raw_tzid) = tzid_param {
        if let Some(tz) = resolve_iana_tz(raw_tzid) {
            let zoned = resolve_local_in_tz(tz, ndt, event_title, warnings);
            return Some(ParsedIcsDateTime {
                iso_string: zoned.to_rfc3339_opts(SecondsFormat::Secs, true),
                timezone: tz.name().to_string(),
                all_day: false,
                kind: ParsedDateTimeKind::Zoned(zoned),
            });
        }

        warnings.push(format!(
            "日程「{}」的时区 \"{}\" 未在 IANA 时区库中匹配，已保留原始本地时间。",
            event_title, raw_tzid
        ));
        return Some(ParsedIcsDateTime {
            iso_string: ndt.format("%Y-%m-%dT%H:%M:%S").to_string(),
            timezone: raw_tzid.to_string(),
            all_day: false,
            kind: ParsedDateTimeKind::Naive(ndt),
        });
    }

    if let Some(cal_tz) = calendar_tz {
        let zoned = resolve_local_in_tz(cal_tz, ndt, event_title, warnings);
        return Some(ParsedIcsDateTime {
            iso_string: zoned.to_rfc3339_opts(SecondsFormat::Secs, true),
            timezone: cal_tz.name().to_string(),
            all_day: false,
            kind: ParsedDateTimeKind::Zoned(zoned),
        });
    }

    Some(ParsedIcsDateTime {
        iso_string: ndt.format("%Y-%m-%dT%H:%M:%S").to_string(),
        timezone: "Local".to_string(),
        all_day: false,
        kind: ParsedDateTimeKind::Naive(ndt),
    })
}

fn parse_naive_ics_datetime(value: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(value, "%Y%m%dT%H%M%S")
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y%m%dT%H%M"))
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S"))
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M"))
        .ok()
}

/// Resolves a local `NaiveDateTime` inside an IANA `Tz`, handling DST transitions cleanly per
/// RFC 5545 §3.3.5:
/// - Fall-back ambiguous hour: picks the earliest occurrence.
/// - Spring-forward nonexistent gap: advances forward until valid and records a warning.
fn resolve_local_in_tz(
    tz: Tz,
    ndt: NaiveDateTime,
    event_title: &str,
    warnings: &mut Vec<String>,
) -> DateTime<Tz> {
    match tz.from_local_datetime(&ndt) {
        LocalResult::Single(dt) => dt,
        LocalResult::Ambiguous(earliest, _) => earliest,
        LocalResult::None => {
            warnings.push(format!(
                "日程「{}」的本地时间 {} 落在时区 {} 的夏令时跳变空档，已按 RFC 5545 自动顺延至有效时刻。",
                event_title,
                ndt.format("%Y-%m-%d %H:%M:%S"),
                tz.name()
            ));
            for step_mins in [60_i64, 30, 90, 120, 180] {
                let candidate = ndt + ChronoDuration::minutes(step_mins);
                match tz.from_local_datetime(&candidate) {
                    LocalResult::Single(dt) => return dt,
                    LocalResult::Ambiguous(earliest, _) => return earliest,
                    LocalResult::None => continue,
                }
            }
            Utc.from_utc_datetime(&ndt).with_timezone(&tz)
        }
    }
}

/// Resolves IANA timezone names, prefixed vendor TZIDs (e.g. `/mozilla.org/.../America/New_York`),
/// and common Microsoft Windows timezone names used by Outlook ICS exports.
fn resolve_iana_tz(raw: &str) -> Option<Tz> {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }

    if let Ok(tz) = trimmed.parse::<Tz>() {
        return Some(tz);
    }

    if let Some(mapped) = map_windows_timezone_to_iana(trimmed) {
        if let Ok(tz) = mapped.parse::<Tz>() {
            return Some(tz);
        }
    }

    // Handle vendor-prefixed TZIDs such as `/freeassociation.sourceforge.net/Tzfile/America/New_York`
    const IANA_PREFIXES: &[&str] = &[
        "Africa/",
        "America/",
        "Antarctica/",
        "Arctic/",
        "Asia/",
        "Atlantic/",
        "Australia/",
        "Europe/",
        "Indian/",
        "Pacific/",
        "Etc/",
    ];
    for prefix in IANA_PREFIXES {
        if let Some(idx) = trimmed.find(prefix) {
            if let Ok(tz) = trimmed[idx..].parse::<Tz>() {
                return Some(tz);
            }
        }
    }

    None
}

fn map_windows_timezone_to_iana(name: &str) -> Option<&'static str> {
    match name.trim().to_ascii_lowercase().as_str() {
        "utc" | "coordinated universal time" => Some("UTC"),
        "gmt" => Some("Etc/GMT"),
        "china standard time" | "beijing" => Some("Asia/Shanghai"),
        "taipei standard time" => Some("Asia/Taipei"),
        "singapore standard time" => Some("Asia/Singapore"),
        "tokyo standard time" => Some("Asia/Tokyo"),
        "korea standard time" => Some("Asia/Seoul"),
        "india standard time" => Some("Asia/Kolkata"),
        "aus eastern standard time" => Some("Australia/Sydney"),
        "gmt standard time" => Some("Europe/London"),
        "w. europe standard time" => Some("Europe/Berlin"),
        "central europe standard time" => Some("Europe/Budapest"),
        "romance standard time" => Some("Europe/Paris"),
        "eastern standard time" => Some("America/New_York"),
        "central standard time" => Some("America/Chicago"),
        "mountain standard time" => Some("America/Denver"),
        "pacific standard time" => Some("America/Los_Angeles"),
        "alaskan standard time" => Some("America/Anchorage"),
        "hawaiian standard time" => Some("Pacific/Honolulu"),
        _ => None,
    }
}

fn find_param<'a>(params: &'a [(String, String)], name: &str) -> Option<&'a str> {
    params
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

fn default_end_iso(start: &ParsedIcsDateTime) -> String {
    match &start.kind {
        ParsedDateTimeKind::AllDay(date) => {
            let next_day = *date + ChronoDuration::days(1);
            format!("{}T00:00:00Z", next_day.format("%Y-%m-%d"))
        }
        _ => start.iso_string.clone(),
    }
}

fn apply_duration_to_start(start: &ParsedIcsDateTime, delta: ChronoDuration) -> String {
    match &start.kind {
        ParsedDateTimeKind::Utc(dt) => (*dt + delta).to_rfc3339_opts(SecondsFormat::Secs, true),
        ParsedDateTimeKind::Zoned(dt) => (*dt + delta).to_rfc3339_opts(SecondsFormat::Secs, true),
        ParsedDateTimeKind::Naive(ndt) => (*ndt + delta).format("%Y-%m-%dT%H:%M:%S").to_string(),
        ParsedDateTimeKind::AllDay(date) => {
            let days = delta.num_days().max(1);
            let next = *date + ChronoDuration::days(days);
            format!("{}T00:00:00Z", next.format("%Y-%m-%d"))
        }
    }
}

/// Parses RFC 5545 duration strings such as `PT1H30M`, `P1D`, `P2W`, `-PT15M`.
fn parse_ics_duration(raw: &str) -> Option<ChronoDuration> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }

    let (sign, rest) = if let Some(r) = s.strip_prefix('-') {
        (-1_i64, r)
    } else if let Some(r) = s.strip_prefix('+') {
        (1_i64, r)
    } else {
        (1_i64, s)
    };

    let rest = rest.strip_prefix('P').or_else(|| rest.strip_prefix('p'))?;
    if rest.is_empty() {
        return None;
    }

    let mut total_secs: i64 = 0;
    let mut in_time = false;
    let mut num_buf = String::new();
    let mut parsed_any = false;

    for ch in rest.chars() {
        if ch == 'T' || ch == 't' {
            in_time = true;
            continue;
        }
        if ch.is_ascii_digit() {
            num_buf.push(ch);
            continue;
        }
        if num_buf.is_empty() {
            return None;
        }
        let val: i64 = num_buf.parse().ok()?;
        num_buf.clear();
        parsed_any = true;

        let unit_secs = match (in_time, ch.to_ascii_uppercase()) {
            (false, 'W') => 7 * 86_400,
            (false, 'D') => 86_400,
            (true, 'H') => 3_600,
            (true, 'M') => 60,
            (true, 'S') => 1,
            _ => return None,
        };
        total_secs = total_secs.checked_add(val.checked_mul(unit_secs)?)?;
    }

    if !parsed_any || !num_buf.is_empty() {
        return None;
    }

    Some(ChronoDuration::seconds(sign.checked_mul(total_secs)?))
}

fn deterministic_event_uid(title: &str, start_at: &str, end_at: &str, location: &str) -> String {
    let payload = format!("{}|{}|{}|{}", title, start_at, end_at, location);
    let h1 = fnv1a_64(payload.as_bytes(), 0xcbf29ce484222325);
    let h2 = fnv1a_64(payload.as_bytes(), 0x84222325cbf29ce4);
    format!("ics-auto-{:016x}{:016x}", h1, h2)
}

fn fnv1a_64(bytes: &[u8], seed: u64) -> u64 {
    let mut hash = seed;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x00000100000001B3);
    }
    hash
}

fn truncate_preview(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        let prefix: String = trimmed.chars().take(max_chars).collect();
        format!("{}…", prefix)
    }
}

// ============================================================================
// Event Weather Risk Evaluator
// ============================================================================

/// Evaluates weather risk for a calendar event against a city's real `WeatherBundle`.
///
/// - Matches `bundle.hourly` (within 48h) by local city date + hour for timed events.
/// - Falls back to `bundle.daily` (within 16 days) for all-day events or events beyond 48h.
/// - Honestly reports `"unknown"` when an event falls outside the 16-day forecast window.
pub fn evaluate_event_weather(
    event: &CalendarEventItem,
    bundle: &WeatherBundle,
) -> CalendarWeatherLink {
    let evaluated_at = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
    let data_source = if bundle.data_source.trim().is_empty() {
        DEFAULT_WEATHER_DATA_SOURCE.to_string()
    } else {
        bundle.data_source.clone()
    };
    let city_id = Some(bundle.city.id);

    let Some((local_date, local_hour)) = extract_event_local_date_hour(event, bundle) else {
        return CalendarWeatherLink {
            event_id: event.id,
            city_id,
            risk_level: "unknown".to_string(),
            summary: "日程开始时间格式无法识别，暂无法匹配天气预报。".to_string(),
            temp_expected: None,
            precip_probability: None,
            wind_speed: None,
            weather_code: None,
            data_source,
            evaluated_at,
        };
    };

    let date_str = local_date.format("%Y-%m-%d").to_string();

    // 1. Prefer hourly forecast for timed events within the 48h hourly window
    if !event.all_day {
        if let Some(hour) = local_hour {
            if let Some(matched_hourly) = find_hourly_point(&bundle.hourly, local_date, hour) {
                return build_hourly_weather_link(
                    event.id,
                    city_id,
                    matched_hourly,
                    &data_source,
                    evaluated_at,
                );
            }
        }
    }

    // 2. Match daily forecast (up to 16 days)
    if let Some(matched_daily) = find_daily_point(&bundle.daily, &date_str) {
        return build_daily_weather_link(
            event.id,
            city_id,
            matched_daily,
            &data_source,
            evaluated_at,
        );
    }

    // 3. Outside the available forecast window — be transparent and honest
    let summary = if let Some(first_date) = bundle
        .daily
        .first()
        .and_then(|d| NaiveDate::parse_from_str(d.date.trim(), "%Y-%m-%d").ok())
    {
        if local_date < first_date {
            format!(
                "日程日期（{}）早于当前预报窗口，请前往天气时光机查看历史天气实况。",
                date_str
            )
        } else {
            OUT_OF_FORECAST_WINDOW_SUMMARY.to_string()
        }
    } else {
        OUT_OF_FORECAST_WINDOW_SUMMARY.to_string()
    };

    CalendarWeatherLink {
        event_id: event.id,
        city_id,
        risk_level: "unknown".to_string(),
        summary,
        temp_expected: None,
        precip_probability: None,
        wind_speed: None,
        weather_code: None,
        data_source,
        evaluated_at,
    }
}

/// Evaluates weather risk for a slice of calendar events against the same `WeatherBundle`.
pub fn evaluate_events_weather(
    events: &[CalendarEventItem],
    bundle: &WeatherBundle,
) -> Vec<CalendarWeatherLink> {
    events
        .iter()
        .map(|event| evaluate_event_weather(event, bundle))
        .collect()
}

fn extract_event_local_date_hour(
    event: &CalendarEventItem,
    bundle: &WeatherBundle,
) -> Option<(NaiveDate, Option<u32>)> {
    let raw = event.start_at.trim();
    if raw.is_empty() {
        return None;
    }

    // All-day events belong to their calendar date regardless of UTC offset.
    if event.all_day {
        let date_prefix = raw.get(..10)?;
        let date = NaiveDate::parse_from_str(date_prefix, "%Y-%m-%d").ok()?;
        return Some((date, None));
    }

    // RFC3339 with offset or Z: convert instant into the forecast city's local timezone.
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        let utc_dt = dt.with_timezone(&Utc);
        if let Some(bundle_tz) = resolve_iana_tz(&bundle.timezone) {
            let local = utc_dt.with_timezone(&bundle_tz);
            return Some((local.date_naive(), Some(local.hour())));
        }
        if let Some(offset) = FixedOffset::east_opt(bundle.utc_offset_seconds) {
            let local = utc_dt.with_timezone(&offset);
            return Some((local.date_naive(), Some(local.hour())));
        }
        return Some((dt.date_naive(), Some(dt.hour())));
    }

    // Naive date-time formats (e.g. "2026-12-30T09:00:00", "2026-12-30T09:00", "2026-12-30 09:00")
    let naive_dt = NaiveDateTime::parse_from_str(raw, "%Y-%m-%dT%H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(raw, "%Y-%m-%dT%H:%M"))
        .or_else(|_| NaiveDateTime::parse_from_str(raw, "%Y-%m-%d %H:%M:%S"))
        .or_else(|_| NaiveDateTime::parse_from_str(raw, "%Y-%m-%d %H:%M"))
        .ok();

    if let Some(ndt) = naive_dt {
        if let Some(event_tz) = resolve_iana_tz(&event.timezone) {
            let mut ignored = Vec::new();
            let zoned = resolve_local_in_tz(event_tz, ndt, &event.title, &mut ignored);
            if let Some(bundle_tz) = resolve_iana_tz(&bundle.timezone) {
                let local = zoned.with_timezone(&bundle_tz);
                return Some((local.date_naive(), Some(local.hour())));
            }
            if let Some(offset) = FixedOffset::east_opt(bundle.utc_offset_seconds) {
                let local = zoned.with_timezone(&offset);
                return Some((local.date_naive(), Some(local.hour())));
            }
        }
        return Some((ndt.date(), Some(ndt.hour())));
    }

    // Date-only fallback
    if let Ok(date) = NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
        return Some((date, None));
    }

    None
}

fn find_hourly_point(
    hourly: &[HourlyForecastPoint],
    target_date: NaiveDate,
    target_hour: u32,
) -> Option<&HourlyForecastPoint> {
    let prefix = format!(
        "{:04}-{:02}-{:02}T{:02}",
        target_date.year(),
        target_date.month(),
        target_date.day(),
        target_hour
    );

    hourly.iter().find(|point| {
        let t = point.time.trim();
        t.starts_with(&prefix)
            || parse_hourly_date_hour(t) == Some((target_date, target_hour))
    })
}

fn parse_hourly_date_hour(time_str: &str) -> Option<(NaiveDate, u32)> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(time_str) {
        return Some((dt.date_naive(), dt.hour()));
    }
    let ndt = NaiveDateTime::parse_from_str(time_str, "%Y-%m-%dT%H:%M")
        .or_else(|_| NaiveDateTime::parse_from_str(time_str, "%Y-%m-%dT%H:%M:%S"))
        .or_else(|_| NaiveDateTime::parse_from_str(time_str, "%Y-%m-%d %H:%M"))
        .ok()?;
    Some((ndt.date(), ndt.hour()))
}

fn find_daily_point<'a>(
    daily: &'a [DailyForecastPoint],
    target_date: &str,
) -> Option<&'a DailyForecastPoint> {
    daily
        .iter()
        .find(|point| point.date.trim().starts_with(target_date))
}

fn finite_opt(v: Option<f64>) -> Option<f64> {
    v.filter(|x| x.is_finite())
}

fn round_one_decimal(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn is_high_risk_wmo(code: i32) -> bool {
    matches!(code, 65 | 66 | 67 | 75 | 82 | 86) || code >= 95
}

fn is_medium_risk_wmo(code: i32) -> bool {
    code >= 51
}

fn classify_risk_level(
    temp_low: Option<f64>,
    temp_high: Option<f64>,
    precip_prob: Option<f64>,
    wind_speed: Option<f64>,
    weather_code: Option<i32>,
) -> &'static str {
    let high_precip = precip_prob.is_some_and(|p| p >= 70.0);
    let high_wind = wind_speed.is_some_and(|w| w >= 40.0);
    let high_wmo = weather_code.is_some_and(is_high_risk_wmo);
    let extreme_cold = temp_low.is_some_and(|t| t < -10.0);
    let extreme_heat = temp_high.is_some_and(|t| t > 37.0);

    if high_precip || high_wind || high_wmo || extreme_cold || extreme_heat {
        return "high";
    }

    let med_precip = precip_prob.is_some_and(|p| p >= 40.0);
    let med_wind = wind_speed.is_some_and(|w| w >= 28.0);
    let med_wmo = weather_code.is_some_and(is_medium_risk_wmo);
    let chilly = temp_low.is_some_and(|t| t < 0.0);
    let hot = temp_high.is_some_and(|t| t > 33.0);

    if med_precip || med_wind || med_wmo || chilly || hot {
        return "medium";
    }

    "low"
}

fn build_hourly_weather_link(
    event_id: i64,
    city_id: Option<i64>,
    point: &HourlyForecastPoint,
    data_source: &str,
    evaluated_at: String,
) -> CalendarWeatherLink {
    let temp = if point.temperature_2m.is_finite() {
        Some(round_one_decimal(point.temperature_2m))
    } else {
        None
    };
    let precip_prob = finite_opt(point.precipitation_probability);
    let wind = finite_opt(point.wind_speed_10m).map(round_one_decimal);
    let code = Some(point.weather_code);

    let risk_level = classify_risk_level(temp, temp, precip_prob, wind, code);
    let temp_text = temp
        .map(|t| format!("气温 {:.1}°C", t))
        .unwrap_or_else(|| "气温暂无读数".to_string());

    let summary = compose_weather_summary(
        "逐小时预报",
        risk_level,
        &temp_text,
        temp,
        temp,
        precip_prob,
        wind,
        code,
    );

    CalendarWeatherLink {
        event_id,
        city_id,
        risk_level: risk_level.to_string(),
        summary,
        temp_expected: temp,
        precip_probability: precip_prob,
        wind_speed: wind,
        weather_code: code,
        data_source: data_source.to_string(),
        evaluated_at,
    }
}

fn build_daily_weather_link(
    event_id: i64,
    city_id: Option<i64>,
    point: &DailyForecastPoint,
    data_source: &str,
    evaluated_at: String,
) -> CalendarWeatherLink {
    let t_min = if point.temperature_2m_min.is_finite() {
        Some(round_one_decimal(point.temperature_2m_min))
    } else {
        None
    };
    let t_max = if point.temperature_2m_max.is_finite() {
        Some(round_one_decimal(point.temperature_2m_max))
    } else {
        None
    };
    let temp_expected = match (t_min, t_max) {
        (Some(lo), Some(hi)) => Some(round_one_decimal((lo + hi) / 2.0)),
        (Some(lo), None) => Some(lo),
        (None, Some(hi)) => Some(hi),
        (None, None) => None,
    };
    let precip_prob = finite_opt(point.precipitation_probability_max);
    let wind = finite_opt(point.wind_speed_10m_max).map(round_one_decimal);
    let code = Some(point.weather_code);

    let risk_level = classify_risk_level(t_min, t_max, precip_prob, wind, code);
    let temp_text = match (t_min, t_max) {
        (Some(lo), Some(hi)) => format!("气温 {:.1}~{:.1}°C", lo, hi),
        (Some(lo), None) => format!("最低气温 {:.1}°C", lo),
        (None, Some(hi)) => format!("最高气温 {:.1}°C", hi),
        (None, None) => "气温暂无读数".to_string(),
    };

    let summary = compose_weather_summary(
        "每日预报",
        risk_level,
        &temp_text,
        t_min,
        t_max,
        precip_prob,
        wind,
        code,
    );

    CalendarWeatherLink {
        event_id,
        city_id,
        risk_level: risk_level.to_string(),
        summary,
        temp_expected,
        precip_probability: precip_prob,
        wind_speed: wind,
        weather_code: code,
        data_source: data_source.to_string(),
        evaluated_at,
    }
}

#[allow(clippy::too_many_arguments)]
fn compose_weather_summary(
    granularity_label: &str,
    risk_level: &str,
    temp_text: &str,
    temp_low: Option<f64>,
    temp_high: Option<f64>,
    precip_prob: Option<f64>,
    wind_speed: Option<f64>,
    weather_code: Option<i32>,
) -> String {
    let risk_badge = match risk_level {
        "high" => "高风险",
        "medium" => "中风险",
        "low" => "低风险",
        _ => "未知风险",
    };

    let condition = weather_code
        .map(wmo_description_zh)
        .unwrap_or("天气状况未知");

    let mut metrics = vec![condition.to_string(), temp_text.to_string()];
    if let Some(p) = precip_prob {
        metrics.push(format!("降水概率 {:.0}%", p));
    }
    if let Some(w) = wind_speed {
        metrics.push(format!("风速 {:.1} km/h", w));
    }

    let mut tips: Vec<&'static str> = Vec::new();
    if weather_code.is_some_and(|c| c >= 95) {
        tips.push("警惕雷暴大风，尽量取消或改期户外活动");
    } else if precip_prob.is_some_and(|p| p >= 70.0)
        || weather_code.is_some_and(|c| matches!(c, 65 | 66 | 67 | 75 | 82 | 86))
    {
        tips.push("强降水或恶劣雨雪风险高，建议备好防风雨具并提前预留通勤时间");
    } else if precip_prob.is_some_and(|p| p >= 40.0) || weather_code.is_some_and(|c| c >= 51) {
        tips.push("存在降水可能，建议随身携带雨具");
    }

    if wind_speed.is_some_and(|w| w >= 40.0) {
        tips.push("风力强劲，出行注意防风并远离临时搭建物");
    } else if wind_speed.is_some_and(|w| w >= 28.0) {
        tips.push("风力偏大，建议穿着防风外套");
    }

    if temp_high.is_some_and(|t| t > 37.0) {
        tips.push("极端高温，注意防暑降温与补充水分");
    } else if temp_high.is_some_and(|t| t > 33.0) {
        tips.push("天气偏热，户外活动注意防晒补水");
    }

    if temp_low.is_some_and(|t| t < -10.0) {
        tips.push("严寒低温，务必加强防寒保暖并留意路面结冰");
    } else if temp_low.is_some_and(|t| t < 0.0) {
        tips.push("气温低于冰点，注意保暖防滑");
    }

    let action_text = if tips.is_empty() {
        "天气条件总体平稳，适宜按计划出行。".to_string()
    } else {
        format!("{}。", tips.join("；"))
    };

    format!(
        "【{} · {}】{}。{}",
        risk_badge,
        granularity_label,
        metrics.join("，"),
        action_text
    )
}

fn wmo_description_zh(code: i32) -> &'static str {
    match code {
        0 => "晴朗",
        1 => "晴间多云",
        2 => "多云",
        3 => "阴天",
        45 => "有雾",
        48 => "冻雾",
        51 => "小毛毛雨",
        53 => "中毛毛雨",
        55 => "密毛毛雨",
        56 | 57 => "冻毛毛雨",
        61 => "小雨",
        63 => "中雨",
        65 => "大雨",
        66 | 67 => "冻雨",
        71 => "小雪",
        73 => "中雪",
        75 => "大雪",
        77 => "米雪",
        80 => "小阵雨",
        81 => "中阵雨",
        82 => "强阵雨",
        85 => "小阵雪",
        86 => "强阵雪",
        95 => "雷暴",
        96 | 99 => "雷暴伴冰雹",
        _ => "复杂天气",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{City, CurrentWeather};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn sample_city(timezone: &str) -> City {
        City {
            id: 1,
            name: "北京".to_string(),
            local_name: Some("北京".to_string()),
            country: "中国".to_string(),
            country_code: "CN".to_string(),
            admin1: "Beijing".to_string(),
            latitude: 39.9042,
            longitude: 116.4074,
            timezone: timezone.to_string(),
            is_default: true,
            sort_order: 0,
            is_auto_located: false,
            created_at: "2026-12-29T00:00:00Z".to_string(),
            updated_at: "2026-12-29T00:00:00Z".to_string(),
        }
    }

    fn sample_bundle() -> WeatherBundle {
        WeatherBundle {
            city: sample_city("Asia/Shanghai"),
            timezone: "Asia/Shanghai".to_string(),
            utc_offset_seconds: 28800,
            current: CurrentWeather {
                time: "2026-12-29T10:00".to_string(),
                temperature_2m: 15.0,
                apparent_temperature: 14.0,
                relative_humidity_2m: 45.0,
                precipitation: 0.0,
                rain: 0.0,
                showers: 0.0,
                snowfall: 0.0,
                weather_code: 1,
                cloud_cover: 20.0,
                pressure_msl: 1018.0,
                wind_speed_10m: 10.0,
                wind_direction_10m: 180.0,
                wind_gusts_10m: 16.0,
                visibility: Some(15000.0),
                uv_index: Some(3.0),
                is_day: true,
            },
            hourly: vec![
                // Benign low-risk hour
                HourlyForecastPoint {
                    time: "2026-12-30T09:00".to_string(),
                    temperature_2m: 18.4,
                    apparent_temperature: Some(17.8),
                    precipitation_probability: Some(10.0),
                    precipitation: Some(0.0),
                    weather_code: 1,
                    wind_speed_10m: Some(11.5),
                    wind_direction_10m: Some(120.0),
                    relative_humidity_2m: Some(42.0),
                    uv_index: Some(3.5),
                    visibility: Some(20000.0),
                    is_day: true,
                },
                // Medium-risk hour (light rain + 50% precip prob)
                HourlyForecastPoint {
                    time: "2026-12-30T14:00".to_string(),
                    temperature_2m: 16.2,
                    apparent_temperature: Some(15.0),
                    precipitation_probability: Some(50.0),
                    precipitation: Some(1.2),
                    weather_code: 61,
                    wind_speed_10m: Some(18.0),
                    wind_direction_10m: Some(200.0),
                    relative_humidity_2m: Some(72.0),
                    uv_index: Some(1.2),
                    visibility: Some(8000.0),
                    is_day: true,
                },
                // High-risk hour (thunderstorm + 85% precip + 46 km/h wind)
                HourlyForecastPoint {
                    time: "2026-12-30T19:00".to_string(),
                    temperature_2m: 12.0,
                    apparent_temperature: Some(9.5),
                    precipitation_probability: Some(85.0),
                    precipitation: Some(14.0),
                    weather_code: 95,
                    wind_speed_10m: Some(46.5),
                    wind_direction_10m: Some(310.0),
                    relative_humidity_2m: Some(90.0),
                    uv_index: Some(0.0),
                    visibility: Some(2500.0),
                    is_day: false,
                },
            ],
            daily: vec![
                DailyForecastPoint {
                    date: "2026-12-29".to_string(),
                    weather_code: 1,
                    temperature_2m_max: 17.0,
                    temperature_2m_min: 7.0,
                    sunrise: Some("2026-12-29T07:35".to_string()),
                    sunset: Some("2026-12-29T16:58".to_string()),
                    uv_index_max: Some(3.0),
                    precipitation_sum: Some(0.0),
                    precipitation_probability_max: Some(5.0),
                    wind_speed_10m_max: Some(12.0),
                    wind_direction_10m_dominant: Some(180.0),
                },
                DailyForecastPoint {
                    date: "2026-12-30".to_string(),
                    weather_code: 61,
                    temperature_2m_max: 19.0,
                    temperature_2m_min: 9.0,
                    sunrise: Some("2026-12-30T07:35".to_string()),
                    sunset: Some("2026-12-30T16:59".to_string()),
                    uv_index_max: Some(3.2),
                    precipitation_sum: Some(5.4),
                    precipitation_probability_max: Some(55.0),
                    wind_speed_10m_max: Some(24.0),
                    wind_direction_10m_dominant: Some(200.0),
                },
                // Extreme heat day (within 16-day window, outside 48h hourly)
                DailyForecastPoint {
                    date: "2027-01-05".to_string(),
                    weather_code: 0,
                    temperature_2m_max: 38.5,
                    temperature_2m_min: 25.5,
                    sunrise: Some("2027-01-05T07:36".to_string()),
                    sunset: Some("2027-01-05T17:04".to_string()),
                    uv_index_max: Some(9.0),
                    precipitation_sum: Some(0.0),
                    precipitation_probability_max: Some(5.0),
                    wind_speed_10m_max: Some(14.0),
                    wind_direction_10m_dominant: Some(160.0),
                },
                // Medium wind day (within 16-day window)
                DailyForecastPoint {
                    date: "2027-01-06".to_string(),
                    weather_code: 2,
                    temperature_2m_max: 14.0,
                    temperature_2m_min: 5.0,
                    sunrise: Some("2027-01-06T07:36".to_string()),
                    sunset: Some("2027-01-06T17:05".to_string()),
                    uv_index_max: Some(3.0),
                    precipitation_sum: Some(0.0),
                    precipitation_probability_max: Some(15.0),
                    wind_speed_10m_max: Some(31.0),
                    wind_direction_10m_dominant: Some(330.0),
                },
            ],
            air_quality: None,
            data_source: "open_meteo_forecast".to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: "2026-12-29T02:00:00Z".to_string(),
            warning_message: None,
        }
    }

    fn sample_event(id: i64, start_at: &str, timezone: &str, all_day: bool) -> CalendarEventItem {
        CalendarEventItem {
            id,
            source_id: 1,
            source_name: "本地日历".to_string(),
            provider: "local".to_string(),
            external_uid: format!("uid-{}", id),
            title: "户外行程".to_string(),
            description: None,
            location: Some("朝阳公园".to_string()),
            start_at: start_at.to_string(),
            end_at: start_at.to_string(),
            timezone: timezone.to_string(),
            all_day,
            city_id: Some(1),
            weather_link: None,
            data_source: "calendar_service".to_string(),
        }
    }

    fn sample_source(
        provider: &str,
        source_url: Option<&str>,
        access_scope: &str,
        auth_status: &str,
    ) -> CalendarSource {
        CalendarSource {
            id: 10,
            name: "外部订阅日历".to_string(),
            provider: provider.to_string(),
            source_url: source_url.map(ToOwned::to_owned),
            access_scope: access_scope.to_string(),
            auth_status: auth_status.to_string(),
            enabled: true,
            last_synced_at: None,
            last_error: None,
            data_source: "calendar_service".to_string(),
            created_at: "2026-12-29T00:00:00Z".to_string(),
            updated_at: "2026-12-29T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn test_parse_ics_multi_event_tzid_dst_utc_all_day_unfolding_and_valarm() {
        let ics = "\u{FEFF}BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
PRODID:-//WeatherDesktop//Calendar Test//EN\r\n\
BEGIN:VEVENT\r\n\
UID:evt-utc-001\r\n\
SUMMARY:Product Sync\\, Q4\\; Phase\r\n 1\\\\Review\r\n\
DESCRIPTION:Line 1\\nLine 2\r\n\t continuation\r\n\
LOCATION:Room A\\, Floor 5\r\n\
DTSTART:20261230T090000Z\r\n\
DTEND:20261230T103000Z\r\n\
BEGIN:VALARM\r\n\
ACTION:DISPLAY\r\n\
SUMMARY:SHOULD NOT OVERWRITE\r\n\
DESCRIPTION:ALARM BODY SHOULD NOT OVERWRITE\r\n\
TRIGGER:-PT15M\r\n\
END:VALARM\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:evt-shanghai-002\r\n\
SUMMARY:上海客户拜访\r\n\
DTSTART;TZID=Asia/Shanghai:20261230T090000\r\n\
DTEND;TZID=Asia/Shanghai:20261230T110000\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:evt-ny-dst-summer\r\n\
SUMMARY:NYC Summer Summit\r\n\
DTSTART;TZID=\"America/New_York\":20260715T140000\r\n\
DURATION:PT1H30M\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:evt-ny-std-winter\r\n\
SUMMARY:NYC Winter Sync\r\n\
DTSTART;TZID=America/New_York:20260115T140000\r\n\
DTEND;TZID=America/New_York:20260115T150000\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
SUMMARY:全天团建（无UID）\r\n\
DTSTART;VALUE=DATE:20261230\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:evt-broken-date\r\n\
SUMMARY:坏时间日程\r\n\
DTSTART:NOT-A-VALID-DATE\r\n\
END:VEVENT\r\n\
END:VCALENDAR\r\n";

        let (events, warnings) = parse_ics(ics).expect("valid multi-event ICS should parse");
        assert_eq!(events.len(), 5, "broken event should be skipped cleanly");

        // 1. UTC event + unfolding + unescaping + VALARM isolation
        let utc_evt = &events[0];
        assert_eq!(utc_evt.external_uid, "evt-utc-001");
        assert_eq!(utc_evt.title, "Product Sync, Q4; Phase1\\Review");
        assert_eq!(
            utc_evt.description.as_deref(),
            Some("Line 1\nLine 2 continuation")
        );
        assert_eq!(utc_evt.location.as_deref(), Some("Room A, Floor 5"));
        assert_eq!(utc_evt.start_at, "2026-12-30T09:00:00Z");
        assert_eq!(utc_evt.end_at, "2026-12-30T10:30:00Z");
        assert_eq!(utc_evt.timezone, "UTC");
        assert!(!utc_evt.all_day);

        // 2. TZID Asia/Shanghai (+08:00)
        let sh_evt = &events[1];
        assert_eq!(sh_evt.external_uid, "evt-shanghai-002");
        assert_eq!(sh_evt.timezone, "Asia/Shanghai");
        assert_eq!(sh_evt.start_at, "2026-12-30T09:00:00+08:00");
        assert_eq!(sh_evt.end_at, "2026-12-30T11:00:00+08:00");
        assert!(!sh_evt.all_day);

        // 3. TZID America/New_York during summer DST (EDT = -04:00) + DURATION
        let ny_dst = &events[2];
        assert_eq!(ny_dst.timezone, "America/New_York");
        assert_eq!(ny_dst.start_at, "2026-07-15T14:00:00-04:00");
        assert_eq!(ny_dst.end_at, "2026-07-15T15:30:00-04:00");

        // 4. TZID America/New_York during winter standard time (EST = -05:00)
        let ny_winter = &events[3];
        assert_eq!(ny_winter.timezone, "America/New_York");
        assert_eq!(ny_winter.start_at, "2026-01-15T14:00:00-05:00");
        assert_eq!(ny_winter.end_at, "2026-01-15T15:00:00-05:00");

        // 5. All-day VALUE=DATE + deterministic fallback UID + default 1-day end
        let all_day = &events[4];
        assert!(all_day.all_day);
        assert_eq!(all_day.start_at, "2026-12-30T00:00:00Z");
        assert_eq!(all_day.end_at, "2026-12-31T00:00:00Z");
        assert!(all_day.external_uid.starts_with("ics-auto-"));

        // Re-parsing must produce the exact same deterministic fallback UID
        let (events_again, _) = parse_ics(ics).expect("re-parse must succeed");
        assert_eq!(events_again[4].external_uid, all_day.external_uid);

        // Warnings recorded for missing UID and skipped broken DTSTART
        assert!(warnings.iter().any(|w| w.contains("缺少 UID")));
        assert!(warnings.iter().any(|w| w.contains("坏时间日程")));
    }

    #[test]
    fn test_parse_ics_handles_lf_unfolding_windows_tzid_vtimezone_and_dst_transitions() {
        let ics = "BEGIN:VCALENDAR\n\
VERSION:2.0\n\
BEGIN:VTIMEZONE\n\
TZID:America/New_York\n\
BEGIN:DAYLIGHT\n\
DTSTART:19700308T020000\n\
TZOFFSETFROM:-0500\n\
TZOFFSETTO:-0400\n\
END:DAYLIGHT\n\
BEGIN:STANDARD\n\
DTSTART:19701101T020000\n\
TZOFFSETFROM:-0400\n\
TZOFFSETTO:-0500\n\
END:STANDARD\n\
END:VTIMEZONE\n\
BEGIN:VEVENT\n\
UID:win-tz-001\n\
SUMMARY:Outlook\n Meeting\n\
DTSTART;TZID=\"China Standard Time\":20261230T083000\n\
DTEND;TZID=\"China Standard Time\":20261230T093000\n\
END:VEVENT\n\
BEGIN:VEVENT\n\
UID:dst-gap-002\n\
SUMMARY:Spring Forward Gap\n\
DTSTART;TZID=America/New_York:20260308T023000\n\
END:VEVENT\n\
BEGIN:VEVENT\n\
UID:dst-fallback-003\n\
SUMMARY:Fall Back Ambiguous Hour\n\
DTSTART;TZID=America/New_York:20261101T013000\n\
END:VEVENT\n\
END:VCALENDAR\n";

        let (events, warnings) =
            parse_ics(ics).expect("LF folding + VTIMEZONE + Windows TZ + DST transitions should parse");
        assert_eq!(events.len(), 3);

        assert_eq!(events[0].title, "OutlookMeeting");
        assert_eq!(events[0].timezone, "Asia/Shanghai");
        assert_eq!(events[0].start_at, "2026-12-30T08:30:00+08:00");

        // 2026-03-08 02:30 does not exist in America/New_York; advanced to 03:30 EDT (-04:00)
        assert_eq!(events[1].timezone, "America/New_York");
        assert_eq!(events[1].start_at, "2026-03-08T03:30:00-04:00");
        assert!(warnings.iter().any(|w| w.contains("夏令时跳变空档")));

        // 2026-11-01 01:30 occurs twice in America/New_York; RFC 5545 selects earliest (-04:00)
        assert_eq!(events[2].timezone, "America/New_York");
        assert_eq!(events[2].start_at, "2026-11-01T01:30:00-04:00");
    }

    #[test]
    fn test_parse_ics_rejects_malformed_text() {
        let samples = [
            "",
            "   \r\n  ",
            "<html><body>404 Not Found</body></html>",
            "{\"error\": \"not an ics file\"}",
            "BEGIN:VEVENT\nSUMMARY:Orphan Event\nDTSTART:20261230T090000Z\nEND:VEVENT",
        ];

        for bad in samples {
            let err = parse_ics(bad).expect_err("malformed ICS must be rejected");
            match err {
                AppError::Validation(msg) => assert_eq!(msg, INVALID_ICS_ERROR),
                other => panic!("expected Validation error, got {:?}", other),
            }
        }
    }

    #[tokio::test]
    async fn test_fetch_remote_ics_rejects_revoked_and_non_readonly_and_missing_urls() {
        let service = CalendarService::new();

        // 1. Revoked source must be rejected with exact message
        let revoked = sample_source(
            "ics",
            Some("https://example.com/calendar.ics"),
            "read_only",
            "revoked",
        );
        let err = service
            .fetch_remote_ics(&revoked)
            .await
            .expect_err("revoked source must fail");
        match err {
            AppError::Validation(msg) => assert_eq!(msg, REVOKED_SOURCE_ERROR),
            other => panic!("expected Validation error, got {:?}", other),
        }

        // 2. Non-read_only access scope must be rejected
        let write_scope = sample_source(
            "google",
            Some("https://calendar.google.com/calendar/ical/test/basic.ics"),
            "read_write",
            "connected",
        );
        let err = service
            .fetch_remote_ics(&write_scope)
            .await
            .expect_err("non-read_only source must fail");
        assert!(matches!(err, AppError::Validation(_)));

        // 3. Outlook without URL explains read-only ICS link & zero-write OAuth policy
        let outlook_empty = sample_source("outlook", None, "read_only", "unconfigured");
        let err = service
            .fetch_remote_ics(&outlook_empty)
            .await
            .expect_err("outlook without URL must fail");
        match err {
            AppError::Validation(msg) => {
                assert!(msg.contains("Outlook"));
                assert!(msg.contains("ICS"));
                assert!(msg.contains("OAuth"));
            }
            other => panic!("expected Validation error, got {:?}", other),
        }

        // 4. Google without URL explains private read-only ICS link & zero-write OAuth policy
        let google_empty = sample_source("google", Some("   "), "read_only", "unconfigured");
        let err = service
            .fetch_remote_ics(&google_empty)
            .await
            .expect_err("google without URL must fail");
        match err {
            AppError::Validation(msg) => {
                assert!(msg.contains("Google"));
                assert!(msg.contains("iCal"));
                assert!(msg.contains("OAuth"));
            }
            other => panic!("expected Validation error, got {:?}", other),
        }

        // 5. Non-http(s) URL scheme must be rejected
        let bad_scheme = sample_source("ics", Some("file:///C:/secret.ics"), "read_only", "connected");
        assert!(matches!(
            service.fetch_remote_ics(&bad_scheme).await,
            Err(AppError::Validation(_))
        ));
    }

    #[tokio::test]
    async fn test_fetch_remote_ics_succeeds_over_local_http_server() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local test server");
        let addr = listener.local_addr().unwrap();

        let ics_body = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:remote-1\r\nSUMMARY:Remote Sync\r\nDTSTART:20261230T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/calendar; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            ics_body.len(),
            ics_body
        );

        let server = tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = [0_u8; 1024];
                let _ = stream.read(&mut buf).await;
                let _ = stream.write_all(response.as_bytes()).await;
            }
        });

        let service = CalendarService::new();
        let source = sample_source(
            "ics",
            Some(&format!("http://{}/feed.ics", addr)),
            "read_only",
            "connected",
        );

        let fetched = service
            .fetch_remote_ics(&source)
            .await
            .expect("fetch_remote_ics should succeed");
        server.await.unwrap();

        let (events, warnings) = parse_ics(&fetched).expect("fetched ICS must parse");
        assert!(warnings.is_empty());
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].external_uid, "remote-1");
        assert_eq!(events[0].title, "Remote Sync");
    }

    #[test]
    fn test_evaluate_event_weather_risk_levels_and_out_of_range() {
        let bundle = sample_bundle();

        // 1. Low risk (UTC 01:00Z converts to Asia/Shanghai 09:00 -> matches hourly 2026-12-30T09:00)
        let low_evt = sample_event(1, "2026-12-30T01:00:00Z", "UTC", false);
        let low_link = evaluate_event_weather(&low_evt, &bundle);
        assert_eq!(low_link.risk_level, "low");
        assert_eq!(low_link.temp_expected, Some(18.4));
        assert_eq!(low_link.precip_probability, Some(10.0));
        assert_eq!(low_link.wind_speed, Some(11.5));
        assert_eq!(low_link.weather_code, Some(1));
        assert!(low_link.summary.contains("18.4°C"));
        assert!(low_link.summary.contains("10%"));
        assert!(low_link.summary.contains("11.5 km/h"));

        // 2. Medium risk (hourly 14:00: light rain WMO=61, 50% precip prob)
        let med_evt = sample_event(2, "2026-12-30T14:00:00+08:00", "Asia/Shanghai", false);
        let med_link = evaluate_event_weather(&med_evt, &bundle);
        assert_eq!(med_link.risk_level, "medium");
        assert_eq!(med_link.temp_expected, Some(16.2));
        assert_eq!(med_link.precip_probability, Some(50.0));
        assert_eq!(med_link.weather_code, Some(61));
        assert!(med_link.summary.contains("中风险"));
        assert!(med_link.summary.contains("50%"));

        // 3. High risk (hourly 19:00: thunderstorm WMO=95, 85% precip prob, 46.5 km/h wind)
        let high_evt = sample_event(3, "2026-12-30T19:00:00+08:00", "Asia/Shanghai", false);
        let high_link = evaluate_event_weather(&high_evt, &bundle);
        assert_eq!(high_link.risk_level, "high");
        assert_eq!(high_link.precip_probability, Some(85.0));
        assert_eq!(high_link.wind_speed, Some(46.5));
        assert_eq!(high_link.weather_code, Some(95));
        assert!(high_link.summary.contains("高风险"));
        assert!(high_link.summary.contains("雷暴"));
        assert!(high_link.summary.contains("46.5 km/h"));

        // 4. Daily fallback high risk (extreme heat > 37°C on 2027-01-05)
        let heat_evt = sample_event(4, "2027-01-05T10:00:00+08:00", "Asia/Shanghai", false);
        let heat_link = evaluate_event_weather(&heat_evt, &bundle);
        assert_eq!(heat_link.risk_level, "high");
        assert_eq!(heat_link.temp_expected, Some(32.0));
        assert!(heat_link.summary.contains("38.5°C"));
        assert!(heat_link.summary.contains("防暑"));

        // 5. Daily fallback medium risk (wind >= 28 km/h on 2027-01-06) + all-day matching
        let wind_all_day = sample_event(5, "2027-01-06T00:00:00Z", "UTC", true);
        let wind_link = evaluate_event_weather(&wind_all_day, &bundle);
        assert_eq!(wind_link.risk_level, "medium");
        assert_eq!(wind_link.wind_speed, Some(31.0));
        assert!(wind_link.summary.contains("31.0 km/h"));

        // 6. Out of 16-day forecast window -> honest "unknown"
        let far_future = sample_event(6, "2027-02-20T09:00:00+08:00", "Asia/Shanghai", false);
        let unknown_link = evaluate_event_weather(&far_future, &bundle);
        assert_eq!(unknown_link.risk_level, "unknown");
        assert_eq!(unknown_link.temp_expected, None);
        assert_eq!(unknown_link.precip_probability, None);
        assert_eq!(unknown_link.wind_speed, None);
        assert_eq!(unknown_link.weather_code, None);
        assert!(unknown_link.summary.contains(OUT_OF_FORECAST_WINDOW_SUMMARY));

        // 7. Extreme cold (< -10°C) & heavy rain (WMO=65) classify as high; sub-zero (-2°C) as medium
        assert_eq!(
            classify_risk_level(Some(-12.5), Some(-5.0), Some(10.0), Some(10.0), Some(0)),
            "high"
        );
        assert_eq!(
            classify_risk_level(Some(18.0), Some(18.0), None, Some(10.0), Some(65)),
            "high"
        );
        assert_eq!(
            classify_risk_level(Some(-2.0), Some(5.0), Some(10.0), Some(10.0), Some(1)),
            "medium"
        );

        // 8. All-day event in a negative-UTC-offset city keeps its true calendar date
        let mut ny_bundle = sample_bundle();
        ny_bundle.city = sample_city("America/New_York");
        ny_bundle.timezone = "America/New_York".to_string();
        ny_bundle.utc_offset_seconds = -18000;
        let ny_all_day = sample_event(8, "2026-12-30T00:00:00Z", "UTC", true);
        let ny_link = evaluate_event_weather(&ny_all_day, &ny_bundle);
        assert_eq!(ny_link.risk_level, "medium");
        assert_eq!(ny_link.weather_code, Some(61));
    }
}
