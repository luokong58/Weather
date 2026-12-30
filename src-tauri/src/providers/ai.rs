use std::time::{Duration, Instant};

use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::models::{AiTestResult, WeatherBundle};
use crate::services::rule_engine::WeatherContextSnapshot;

const REQUEST_TIMEOUT_SECS: u64 = 30;
const MAX_HISTORY_MESSAGES: usize = 8;
const MAX_PRIMARY_HOURLY_POINTS: usize = 36;
const MAX_COMPARE_HOURLY_POINTS: usize = 12;
const MAX_HISTORICAL_DAYS: usize = 60;
const MAX_LOCAL_RECORDS: usize = 30;

#[derive(Debug, Clone)]
pub struct AiProvider {
    client: reqwest::Client,
}

impl Default for AiProvider {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Serialize)]
struct ChatCompletionRequest {
    model: String,
    messages: Vec<ChatMessagePayload>,
    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct ChatMessagePayload {
    role: String,
    content: String,
}

#[derive(Debug, Deserialize)]
struct ChatCompletionResponse {
    model: Option<String>,
    choices: Option<Vec<ChatCompletionChoice>>,
}

#[derive(Debug, Deserialize)]
struct ChatCompletionChoice {
    message: Option<ChatCompletionMessage>,
}

#[derive(Debug, Deserialize)]
struct ChatCompletionMessage {
    content: Option<Value>,
}

impl AiProvider {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .user_agent("WeatherDesktop/1.0.0")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { client }
    }

    /// Tests connectivity to an OpenAI-compatible `/chat/completions` endpoint with a minimal request.
    /// Measures latency in milliseconds and never exposes the API key in logs or error messages.
    pub async fn test_connection(
        &self,
        base_url: &str,
        model: &str,
        api_key: &str,
    ) -> AppResult<AiTestResult> {
        let endpoint = build_chat_completions_url(base_url)?;
        let model_trimmed = validate_non_empty(model, "模型名称不能为空")?;
        let key_trimmed = validate_non_empty(api_key, "尚未配置 AI API Key")?;

        let payload = ChatCompletionRequest {
            model: model_trimmed.to_string(),
            messages: vec![ChatMessagePayload {
                role: "user".to_string(),
                content: "Reply with OK".to_string(),
            }],
            temperature: Some(0.0),
            max_tokens: Some(16),
        };

        let started = Instant::now();
        let response = match self
            .client
            .post(&endpoint)
            .bearer_auth(key_trimmed)
            .json(&payload)
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                let latency_ms = started.elapsed().as_millis() as u64;
                tracing::warn!(
                    target: "weather::ai",
                    latency_ms,
                    is_timeout = err.is_timeout(),
                    is_connect = err.is_connect(),
                    "AI connection test failed at network layer"
                );
                return Ok(AiTestResult {
                    ok: false,
                    latency_ms,
                    model: model_trimmed.to_string(),
                    message: friendly_network_error(&err),
                });
            }
        };

        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        let latency_ms = started.elapsed().as_millis() as u64;

        if !status.is_success() {
            tracing::warn!(
                target: "weather::ai",
                status = status.as_u16(),
                latency_ms,
                "AI connection test returned non-success HTTP status"
            );
            return Ok(AiTestResult {
                ok: false,
                latency_ms,
                model: model_trimmed.to_string(),
                message: friendly_http_error_message(status, &body, key_trimmed),
            });
        }

        match parse_chat_completion_response(&body) {
            Ok((returned_model, reply)) => {
                let effective_model = returned_model.unwrap_or_else(|| model_trimmed.to_string());
                let preview = truncate_chars(reply.trim(), 32);
                let message = if preview.is_empty() {
                    "连接成功，模型接口响应正常。".to_string()
                } else {
                    format!("连接成功，模型已正常响应（返回：{preview}）。")
                };
                Ok(AiTestResult {
                    ok: true,
                    latency_ms,
                    model: effective_model,
                    message,
                })
            }
            Err(parse_err) => Ok(AiTestResult {
                ok: false,
                latency_ms,
                model: model_trimmed.to_string(),
                message: redact_secret(&parse_err, key_trimmed),
            }),
        }
    }

    /// Sends weather context JSON, recent conversation history (up to 8 messages), and the current
    /// user prompt to an OpenAI-compatible `/chat/completions` endpoint.
    #[allow(clippy::too_many_arguments)]
    pub async fn chat_with_context(
        &self,
        base_url: &str,
        model: &str,
        temperature: f32,
        api_key: &str,
        user_prompt: &str,
        history: &[(String, String)],
        ctx: &WeatherContextSnapshot,
    ) -> AppResult<String> {
        let endpoint = build_chat_completions_url(base_url)?;
        let model_trimmed = validate_non_empty(model, "模型名称不能为空")?;
        let key_trimmed = validate_non_empty(api_key, "尚未配置 AI API Key")?;
        let prompt_trimmed = validate_non_empty(user_prompt, "提问内容不能为空")?;

        let safe_temperature = if temperature.is_finite() {
            temperature.clamp(0.0, 2.0)
        } else {
            0.4
        };

        let messages = build_request_messages(ctx, history, prompt_trimmed)?;
        let payload = ChatCompletionRequest {
            model: model_trimmed.to_string(),
            messages,
            temperature: Some(safe_temperature),
            max_tokens: None,
        };

        let response = self
            .client
            .post(&endpoint)
            .bearer_auth(key_trimmed)
            .json(&payload)
            .send()
            .await
            .map_err(|err| {
                tracing::warn!(
                    target: "weather::ai",
                    is_timeout = err.is_timeout(),
                    is_connect = err.is_connect(),
                    "AI chat request failed at network layer"
                );
                AppError::ExternalService(friendly_network_error(&err))
            })?;

        let status = response.status();
        let body = response.text().await.map_err(|err| {
            tracing::warn!(
                target: "weather::ai",
                is_timeout = err.is_timeout(),
                "Failed to read AI response body"
            );
            AppError::ExternalService("读取 AI 服务响应失败，请稍后重试。".to_string())
        })?;

        if !status.is_success() {
            tracing::warn!(
                target: "weather::ai",
                status = status.as_u16(),
                "AI chat request returned non-success HTTP status"
            );
            return Err(AppError::ExternalService(friendly_http_error_message(
                status,
                &body,
                key_trimmed,
            )));
        }

        let (_, content) = parse_chat_completion_response(&body)
            .map_err(|msg| AppError::ExternalService(redact_secret(&msg, key_trimmed)))?;

        Ok(content)
    }
}

fn validate_non_empty<'a>(value: &'a str, err_msg: &str) -> AppResult<&'a str> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        Err(AppError::Validation(err_msg.to_string()))
    } else {
        Ok(trimmed)
    }
}

fn build_chat_completions_url(base_url: &str) -> AppResult<String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(AppError::Validation("AI Base URL 不能为空".to_string()));
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err(AppError::Validation(
            "AI Base URL 必须以 http:// 或 https:// 开头".to_string(),
        ));
    };

    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || trimmed.chars().any(char::is_whitespace) {
        return Err(AppError::Validation(
            "AI Base URL 格式无效，请填写合法的接口地址".to_string(),
        ));
    }

    if lower.ends_with("/chat/completions") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("{trimmed}/chat/completions"))
    }
}

fn build_system_prompt(ctx: &WeatherContextSnapshot) -> AppResult<String> {
    let compact = compact_context_for_prompt(ctx);
    let ctx_json = serde_json::to_string(&compact)?;
    Ok(format!(
        "你是桌面天气应用 Weather 的智能气象与生活建议助手。请遵循以下严格规则：\n\
        1. 回答请使用清晰、自然、简洁的中文（除非用户明确要求英文），并可结合条理化的要点给出可执行建议。\n\
        2. 你必须严格仅基于下方 JSON 中的真实天气上下文数据进行推理与回答，绝对禁止编造、虚构或臆测任何温度、体感温度、天气代码/天气现象、降水概率、降水量、风速、阵风、能见度、紫外线指数、空气质量（AQI/PM2.5/PM10）、气象预警或历史天气数值。\n\
        3. 若 JSON 中 `weather` 为 `null`，或任意字段（如空气质量、能见度、气象预警、逐小时预报、多城市对比列表、历史天气数据）缺失或为空数组，你必须明确、诚实地告知用户当前缺少该项真实数据并建议刷新或补充查询，严禁自行填补假数据。\n\
        4. 当用户询问多城市对比时，只能对比 `primaryCity` 与 `comparisonCities` 中已提供的真实数据；当用户询问历史天气时，必须明确区分 `historicalDays`（Open-Meteo 历史再分析数据）与 `localRecords`（本应用本地累计保存的观测记录）。\n\
        5. JSON 原始温度单位为摄氏度（°C）、风速单位为 km/h、能见度为米（m）。请结合 `temperatureUnit` 与 `windSpeedUnit` 偏好向用户展示准确换算后的数值。\n\n\
        当前真实天气上下文（紧凑 JSON）：\n{ctx_json}"
    ))
}

fn compact_context_for_prompt(ctx: &WeatherContextSnapshot) -> WeatherContextSnapshot {
    let trim_bundle = |bundle: &WeatherBundle, max_hours: usize| -> WeatherBundle {
        let mut cloned = bundle.clone();
        if cloned.hourly.len() > max_hours {
            let prefix = cloned
                .current
                .time
                .get(..13)
                .unwrap_or(cloned.current.time.as_str());
            let upcoming: Vec<_> = cloned
                .hourly
                .iter()
                .filter(|pt| pt.time.get(..13).unwrap_or(pt.time.as_str()) >= prefix)
                .take(max_hours)
                .cloned()
                .collect();
            if upcoming.is_empty() {
                cloned.hourly.truncate(max_hours);
            } else {
                cloned.hourly = upcoming;
            }
        }
        cloned
    };

    let weather = ctx
        .weather
        .as_ref()
        .map(|b| trim_bundle(b, MAX_PRIMARY_HOURLY_POINTS));

    let comparison_cities = ctx
        .comparison_cities
        .iter()
        .map(|b| trim_bundle(b, MAX_COMPARE_HOURLY_POINTS))
        .collect();

    let historical_days = if ctx.historical_days.len() > MAX_HISTORICAL_DAYS {
        ctx.historical_days[ctx.historical_days.len() - MAX_HISTORICAL_DAYS..].to_vec()
    } else {
        ctx.historical_days.clone()
    };

    let local_records = if ctx.local_records.len() > MAX_LOCAL_RECORDS {
        ctx.local_records[ctx.local_records.len() - MAX_LOCAL_RECORDS..].to_vec()
    } else {
        ctx.local_records.clone()
    };

    WeatherContextSnapshot {
        primary_city: ctx.primary_city.clone(),
        weather,
        active_alerts: ctx.active_alerts.clone(),
        comparison_cities,
        historical_days,
        local_records,
        temperature_unit: ctx.temperature_unit.clone(),
        wind_speed_unit: ctx.wind_speed_unit.clone(),
    }
}

fn build_request_messages(
    ctx: &WeatherContextSnapshot,
    history: &[(String, String)],
    user_prompt: &str,
) -> AppResult<Vec<ChatMessagePayload>> {
    let system_prompt = build_system_prompt(ctx)?;
    let mut messages = Vec::with_capacity(MAX_HISTORY_MESSAGES + 2);
    messages.push(ChatMessagePayload {
        role: "system".to_string(),
        content: system_prompt,
    });

    let valid_history: Vec<ChatMessagePayload> = history
        .iter()
        .filter_map(|(role, content)| {
            let trimmed_content = content.trim();
            if trimmed_content.is_empty() {
                return None;
            }
            let normalized_role = match role.trim().to_ascii_lowercase().as_str() {
                "user" => "user",
                "assistant" => "assistant",
                _ => return None,
            };
            Some(ChatMessagePayload {
                role: normalized_role.to_string(),
                content: trimmed_content.to_string(),
            })
        })
        .collect();

    let start = valid_history.len().saturating_sub(MAX_HISTORY_MESSAGES);
    messages.extend_from_slice(&valid_history[start..]);

    messages.push(ChatMessagePayload {
        role: "user".to_string(),
        content: user_prompt.trim().to_string(),
    });

    Ok(messages)
}

fn parse_chat_completion_response(body: &str) -> Result<(Option<String>, String), String> {
    let parsed: ChatCompletionResponse = serde_json::from_str(body)
        .map_err(|_| "AI 服务返回的数据格式不符合 OpenAI 兼容规范，无法解析响应。".to_string())?;

    let content_val = parsed
        .choices
        .and_then(|mut choices| {
            if choices.is_empty() {
                None
            } else {
                Some(choices.remove(0))
            }
        })
        .and_then(|choice| choice.message)
        .and_then(|msg| msg.content)
        .ok_or_else(|| "AI 服务返回为空（缺少 choices[0].message.content）。".to_string())?;

    let extracted = extract_message_text(&content_val)
        .ok_or_else(|| "AI 模型未返回可显示的文本内容。".to_string())?;

    let trimmed = extracted.trim().to_string();
    if trimmed.is_empty() {
        return Err("AI 模型返回了空白回复，请稍后重试。".to_string());
    }

    Ok((parsed.model, trimmed))
}

fn extract_message_text(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => Some(s.clone()),
        Value::Array(items) => {
            let mut combined = String::new();
            for item in items {
                if let Some(text) = item.get("text").and_then(Value::as_str) {
                    if !combined.is_empty() {
                        combined.push('\n');
                    }
                    combined.push_str(text);
                } else if let Some(s) = item.as_str() {
                    if !combined.is_empty() {
                        combined.push('\n');
                    }
                    combined.push_str(s);
                }
            }
            if combined.is_empty() {
                None
            } else {
                Some(combined)
            }
        }
        _ => None,
    }
}

fn friendly_network_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        format!(
            "连接 AI 服务超时（超过 {REQUEST_TIMEOUT_SECS} 秒），请检查网络状态或稍后重试。"
        )
    } else if err.is_connect() {
        "无法连接到 AI 服务地址，请检查网络连接、代理设置或 Base URL 是否正确。".to_string()
    } else {
        "调用 AI 服务时发生网络异常，请检查网络后重试。".to_string()
    }
}

fn friendly_http_error_message(status: StatusCode, body: &str, api_key: &str) -> String {
    let code = status.as_u16();
    let detail = extract_api_error_detail(body, api_key);

    let base_msg = match status {
        StatusCode::UNAUTHORIZED => {
            "认证失败（HTTP 401）：API Key 无效或已过期，请在设置中核对并重新保存 API Key。"
                .to_string()
        }
        StatusCode::FORBIDDEN => {
            "访问被拒绝（HTTP 403）：当前 API Key 缺少访问该模型或接口的权限，请检查账户权限与额度。"
                .to_string()
        }
        StatusCode::NOT_FOUND => {
            "接口或模型未找到（HTTP 404）：请检查 Base URL 路径与模型名称是否正确。".to_string()
        }
        StatusCode::TOO_MANY_REQUESTS => {
            "请求过于频繁或配额已耗尽（HTTP 429）：已触发服务商限流，请稍后重试或检查账户余额。"
                .to_string()
        }
        s if s.is_server_error() => {
            format!("AI 服务端异常（HTTP {code}）：上游模型服务暂时不可用，请稍后重试。")
        }
        _ => {
            format!("AI 服务拒绝了本次请求（HTTP {code}），请检查模型名称与参数配置。")
        }
    };

    let msg = match detail {
        Some(d) if !d.is_empty() => format!("{base_msg}（服务商提示：{d}）"),
        _ => base_msg,
    };

    redact_secret(&msg, api_key)
}

fn extract_api_error_detail(body: &str, api_key: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(body).ok()?;
    let raw = parsed
        .get("error")
        .and_then(|e| e.get("message").and_then(Value::as_str).or_else(|| e.as_str()))
        .or_else(|| parsed.get("message").and_then(Value::as_str))?;

    let cleaned = redact_secret(raw.trim(), api_key);
    if cleaned.is_empty() {
        None
    } else {
        Some(truncate_chars(&cleaned, 160))
    }
}

fn redact_secret(input: &str, api_key: &str) -> String {
    let key = api_key.trim();
    if key.is_empty() {
        input.to_string()
    } else {
        input.replace(key, "[REDACTED]")
    }
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    let mut chars = input.chars();
    let collected: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{collected}...")
    } else {
        collected
    }
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;
    use crate::models::{City, CurrentWeather};

    fn sample_city() -> City {
        City {
            id: 1,
            name: "Tokyo".to_string(),
            local_name: Some("东京".to_string()),
            country: "Japan".to_string(),
            country_code: "JP".to_string(),
            admin1: "Tokyo".to_string(),
            latitude: 35.68,
            longitude: 139.76,
            timezone: "Asia/Tokyo".to_string(),
            is_default: true,
            sort_order: 0,
            is_auto_located: false,
            created_at: "2025-05-01T00:00:00Z".to_string(),
            updated_at: "2025-05-01T00:00:00Z".to_string(),
        }
    }

    fn sample_ctx(with_weather: bool) -> WeatherContextSnapshot {
        let city = sample_city();
        let weather = if with_weather {
            Some(WeatherBundle {
                city: city.clone(),
                timezone: "Asia/Tokyo".to_string(),
                utc_offset_seconds: 32400,
                current: CurrentWeather {
                    time: "2025-05-10T12:00".to_string(),
                    temperature_2m: 23.4,
                    apparent_temperature: 22.8,
                    relative_humidity_2m: 55.0,
                    precipitation: 0.0,
                    rain: 0.0,
                    showers: 0.0,
                    snowfall: 0.0,
                    weather_code: 1,
                    cloud_cover: 20.0,
                    pressure_msl: 1015.0,
                    wind_speed_10m: 14.0,
                    wind_direction_10m: 90.0,
                    wind_gusts_10m: 21.0,
                    visibility: Some(10000.0),
                    uv_index: Some(6.0),
                    is_day: true,
                },
                hourly: vec![],
                daily: vec![],
                air_quality: None,
                data_source: "Open-Meteo".to_string(),
                from_cache: false,
                is_stale: false,
                fetched_at: "2025-05-10T12:01:00Z".to_string(),
                warning_message: None,
            })
        } else {
            None
        };

        WeatherContextSnapshot {
            primary_city: city,
            weather,
            active_alerts: vec![],
            comparison_cities: vec![],
            historical_days: vec![],
            local_records: vec![],
            temperature_unit: "celsius".to_string(),
            wind_speed_unit: "kmh".to_string(),
        }
    }

    async fn spawn_mock_http_server(status_line: &'static str, body: String) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock");
        let addr = listener.local_addr().expect("local addr");
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let _ = stream.read(&mut buf).await;
                let response = format!(
                    "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(response.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });
        format!("http://{addr}/v1")
    }

    #[test]
    fn builds_and_validates_chat_completions_url() {
        assert_eq!(
            build_chat_completions_url("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("https://api.openai.com/v1///").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("https://proxy.example.com/v1/chat/completions").unwrap(),
            "https://proxy.example.com/v1/chat/completions"
        );
        assert!(build_chat_completions_url("").is_err());
        assert!(build_chat_completions_url("ftp://example.com").is_err());
        assert!(build_chat_completions_url("https://bad url/v1").is_err());
    }

    #[test]
    fn system_prompt_enforces_no_hallucination_and_handles_missing_weather() {
        let ctx_loaded = sample_ctx(true);
        let prompt_loaded = build_system_prompt(&ctx_loaded).unwrap();
        assert!(prompt_loaded.contains("绝对禁止编造"));
        assert!(prompt_loaded.contains("23.4"));
        assert!(prompt_loaded.contains("东京"));

        let ctx_missing = sample_ctx(false);
        let prompt_missing = build_system_prompt(&ctx_missing).unwrap();
        assert!(prompt_missing.contains("\"weather\":null"));
        assert!(prompt_missing.contains("严禁自行填补假数据"));
        assert!(!prompt_missing.contains("23.4"));
    }

    #[test]
    fn request_messages_cap_history_to_last_eight_and_append_current_prompt() {
        let ctx = sample_ctx(true);
        let mut history = Vec::new();
        for i in 1..=12 {
            let role = if i % 2 == 1 { "user" } else { "assistant" };
            history.push((role.to_string(), format!("msg-{i}")));
        }
        history.push(("system".to_string(), "should-be-ignored".to_string()));
        history.push(("user".to_string(), "   ".to_string()));

        let messages = build_request_messages(&ctx, &history, "现在需要带伞吗？").unwrap();
        // 1 system + 8 history + 1 current user = 10
        assert_eq!(messages.len(), 10);
        assert_eq!(messages[0].role, "system");
        assert_eq!(messages[1].content, "msg-5");
        assert_eq!(messages[8].content, "msg-12");
        assert_eq!(messages[9].role, "user");
        assert_eq!(messages[9].content, "现在需要带伞吗？");
    }

    #[test]
    fn http_errors_are_friendly_and_redact_api_key() {
        let secret = "sk-test-ultra-secret-987654321";
        let reflected_body = format!(r#"{{"error":{{"message":"Invalid API key provided: {secret}"}}}}"#);

        let err_401 = friendly_http_error_message(StatusCode::UNAUTHORIZED, &reflected_body, secret);
        assert!(err_401.contains("HTTP 401"));
        assert!(!err_401.contains(secret));
        assert!(err_401.contains("[REDACTED]"));

        let err_403 = friendly_http_error_message(StatusCode::FORBIDDEN, "{}", secret);
        assert!(err_403.contains("HTTP 403"));
        assert!(!err_403.contains(secret));

        let err_404 = friendly_http_error_message(StatusCode::NOT_FOUND, "{}", secret);
        assert!(err_404.contains("HTTP 404"));

        let err_429 = friendly_http_error_message(StatusCode::TOO_MANY_REQUESTS, "{}", secret);
        assert!(err_429.contains("HTTP 429"));

        let err_503 = friendly_http_error_message(StatusCode::SERVICE_UNAVAILABLE, "{}", secret);
        assert!(err_503.contains("HTTP 503"));
    }

    #[test]
    fn parses_string_and_multipart_completion_responses() {
        let standard = r#"{"model":"gpt-4o-mini","choices":[{"message":{"role":"assistant","content":"OK"}}]}"#;
        let (model, text) = parse_chat_completion_response(standard).unwrap();
        assert_eq!(model.as_deref(), Some("gpt-4o-mini"));
        assert_eq!(text, "OK");

        let multipart = r#"{"model":"custom","choices":[{"message":{"content":[{"type":"text","text":"今日晴朗"},{"type":"text","text":"无需带伞"}]}}]}"#;
        let (_, multi_text) = parse_chat_completion_response(multipart).unwrap();
        assert_eq!(multi_text, "今日晴朗\n无需带伞");

        assert!(parse_chat_completion_response(r#"{"choices":[]}"#).is_err());
        assert!(parse_chat_completion_response("not-json").is_err());
    }

    #[tokio::test]
    async fn test_connection_handles_success_and_401_without_leaking_key() {
        let provider = AiProvider::new();
        let secret = "sk-live-secret-token-xyz";

        let ok_url = spawn_mock_http_server(
            "200 OK",
            r#"{"model":"gpt-4o-mini","choices":[{"message":{"role":"assistant","content":"OK"}}]}"#
                .to_string(),
        )
        .await;
        let ok_res = provider
            .test_connection(&ok_url, "gpt-4o-mini", secret)
            .await
            .unwrap();
        assert!(ok_res.ok);
        assert_eq!(ok_res.model, "gpt-4o-mini");
        assert!(ok_res.message.contains("连接成功"));
        assert!(!ok_res.message.contains(secret));

        let err_url = spawn_mock_http_server(
            "401 Unauthorized",
            format!(r#"{{"error":{{"message":"Bad key {secret}"}}}}"#),
        )
        .await;
        let err_res = provider
            .test_connection(&err_url, "gpt-4o-mini", secret)
            .await
            .unwrap();
        assert!(!err_res.ok);
        assert!(err_res.message.contains("HTTP 401"));
        assert!(!err_res.message.contains(secret));
    }

    #[tokio::test]
    async fn chat_with_context_succeeds_and_maps_rate_limit_errors() {
        let provider = AiProvider::new();
        let secret = "sk-chat-secret-abc";
        let ctx = sample_ctx(true);

        let ok_url = spawn_mock_http_server(
            "200 OK",
            r#"{"model":"gpt-4o-mini","choices":[{"message":{"role":"assistant","content":"东京当前23.4°C，天气晴朗。"}}]}"#
                .to_string(),
        )
        .await;
        let reply = provider
            .chat_with_context(
                &ok_url,
                "gpt-4o-mini",
                0.4,
                secret,
                "东京今天天气如何？",
                &[("user".to_string(), "你好".to_string())],
                &ctx,
            )
            .await
            .unwrap();
        assert!(reply.contains("23.4°C"));

        let rate_limit_url = spawn_mock_http_server(
            "429 Too Many Requests",
            format!(r#"{{"error":{{"message":"Rate limit hit for {secret}"}}}}"#),
        )
        .await;
        let err = provider
            .chat_with_context(
                &rate_limit_url,
                "gpt-4o-mini",
                0.4,
                secret,
                "东京今天天气如何？",
                &[],
                &ctx,
            )
            .await
            .unwrap_err();
        let err_str = err.to_string();
        assert!(err_str.contains("HTTP 429"));
        assert!(!err_str.contains(secret));
    }
}
