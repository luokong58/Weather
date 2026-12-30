use std::time::Duration;

use chrono::Utc;
use serde::Deserialize;

use crate::error::{AppError, AppResult};
use crate::models::{RadarFrame, RadarManifest};

pub const RAINVIEWER_DEFAULT_ENDPOINT: &str =
    "https://api.rainviewer.com/public/weather-maps.json";
pub const RAINVIEWER_PROVIDER_ID: &str = "rainviewer";
pub const RAINVIEWER_ATTRIBUTION: &str = "Weather Radar by RainViewer";
pub const RAINVIEWER_MAX_ZOOM: u8 = 7;
pub const RAINVIEWER_FREE_TIER_NOTICE: &str =
    "RainViewer 免费公开接口仅提供过去约 2 小时的历史雷达帧，最大缩放级别为 7，不提供未来雷达预测。";

const RAINVIEWER_TIMEOUT_SECS: u64 = 12;
const RAINVIEWER_USER_AGENT: &str = "WeatherDesktop/1.0.0";

#[derive(Debug, Clone)]
pub struct RainViewerProvider {
    client: reqwest::Client,
    endpoint: String,
}

#[derive(Debug, Deserialize)]
struct RawRainViewerManifest {
    #[serde(default)]
    #[allow(dead_code)]
    version: Option<String>,
    generated: i64,
    host: String,
    radar: RawRadarSection,
}

#[derive(Debug, Deserialize)]
struct RawRadarSection {
    #[serde(default)]
    past: Option<Vec<RawRadarFrame>>,
    #[serde(default)]
    nowcast: Option<Vec<RawRadarFrame>>,
}

#[derive(Debug, Deserialize)]
struct RawRadarFrame {
    time: i64,
    path: String,
}

impl Default for RainViewerProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl RainViewerProvider {
    pub fn new() -> Self {
        Self::with_endpoint(RAINVIEWER_DEFAULT_ENDPOINT.to_string())
    }

    pub fn with_endpoint(endpoint: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(RAINVIEWER_TIMEOUT_SECS))
            .user_agent(RAINVIEWER_USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { client, endpoint }
    }

    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }

    /// Fetches the live RainViewer weather maps manifest and returns both the parsed
    /// `RadarManifest` and the raw JSON string (useful for SQLite cache storage).
    pub async fn fetch_manifest_with_raw(&self) -> AppResult<(RadarManifest, String)> {
        let response = self.client.get(&self.endpoint).send().await.map_err(|err| {
            if err.is_timeout() {
                AppError::ExternalService(format!("RainViewer 雷达清单请求超时: {err}"))
            } else {
                AppError::ExternalService(format!("RainViewer 雷达清单请求失败: {err}"))
            }
        })?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::ExternalService(format!(
                "RainViewer 雷达接口返回异常状态码: HTTP {}",
                status.as_u16()
            )));
        }

        let body = response.text().await.map_err(|err| {
            AppError::ExternalService(format!("读取 RainViewer 雷达响应失败: {err}"))
        })?;

        let fetched_at = Utc::now().to_rfc3339();
        let manifest = parse_manifest_json(&body, false, fetched_at)?;
        Ok((manifest, body))
    }

    /// Fetches and parses the live RainViewer radar manifest.
    /// Never fabricates radar frames when the service fails, times out, or returns empty `past`.
    pub async fn fetch_manifest(&self) -> AppResult<RadarManifest> {
        let (manifest, _raw) = self.fetch_manifest_with_raw().await?;
        Ok(manifest)
    }
}

/// Parses a RainViewer manifest JSON string into a `RadarManifest`.
/// Supports both raw RainViewer API JSON payloads (recommended for cache storage)
/// and previously serialized `RadarManifest` cache entries.
pub fn parse_manifest_json(
    json_str: &str,
    from_cache: bool,
    fetched_at: String,
) -> AppResult<RadarManifest> {
    let raw_parse_err = match serde_json::from_str::<RawRainViewerManifest>(json_str) {
        Ok(raw) => return build_manifest_from_raw(raw, from_cache, fetched_at),
        Err(err) => err,
    };

    if let Ok(mut cached) = serde_json::from_str::<RadarManifest>(json_str) {
        let normalized_host = cached.host.trim().trim_end_matches('/').to_string();
        if is_valid_http_host(&normalized_host) && !cached.past_frames.is_empty() {
            cached.host = normalized_host;
            cached.provider = RAINVIEWER_PROVIDER_ID.to_string();
            cached.attribution = RAINVIEWER_ATTRIBUTION.to_string();
            cached.max_zoom = RAINVIEWER_MAX_ZOOM;
            cached.free_tier_notice = RAINVIEWER_FREE_TIER_NOTICE.to_string();
            cached.from_cache = from_cache;
            cached.fetched_at = fetched_at;
            return Ok(cached);
        }
    }

    Err(AppError::ExternalService(format!(
        "RainViewer 雷达清单 JSON 解析失败: {raw_parse_err}"
    )))
}

fn build_manifest_from_raw(
    raw: RawRainViewerManifest,
    from_cache: bool,
    fetched_at: String,
) -> AppResult<RadarManifest> {
    let normalized_host = raw.host.trim().trim_end_matches('/').to_string();
    if !is_valid_http_host(&normalized_host) {
        return Err(AppError::ExternalService(
            "RainViewer 雷达清单缺少有效的瓦片主机地址 (host)".to_string(),
        ));
    }

    let raw_past = raw.radar.past.unwrap_or_default();
    let mut past_frames: Vec<RadarFrame> = raw_past
        .into_iter()
        .filter_map(|frame| {
            let trimmed_path = frame.path.trim().trim_end_matches('/');
            if trimmed_path.is_empty() {
                return None;
            }
            let normalized_path = if trimmed_path.starts_with('/') {
                trimmed_path.to_string()
            } else {
                format!("/{trimmed_path}")
            };
            let tile_url_template = format!(
                "{}{}/256/{{z}}/{{x}}/{{y}}/2/1_1.png",
                normalized_host, normalized_path
            );
            Some(RadarFrame {
                time: frame.time,
                path: normalized_path,
                tile_url_template,
            })
        })
        .collect();

    if past_frames.is_empty() {
        return Err(AppError::ExternalService(
            "RainViewer 雷达清单未返回任何可用的历史雷达帧 (past 为空)".to_string(),
        ));
    }

    past_frames.sort_by_key(|frame| frame.time);

    let has_nowcast = raw
        .radar
        .nowcast
        .as_ref()
        .map(|frames| frames.iter().any(|frame| !frame.path.trim().is_empty()))
        .unwrap_or(false);

    Ok(RadarManifest {
        provider: RAINVIEWER_PROVIDER_ID.to_string(),
        attribution: RAINVIEWER_ATTRIBUTION.to_string(),
        host: normalized_host,
        generated_at: raw.generated,
        max_zoom: RAINVIEWER_MAX_ZOOM,
        past_frames,
        has_nowcast,
        free_tier_notice: RAINVIEWER_FREE_TIER_NOTICE.to_string(),
        from_cache,
        fetched_at,
    })
}

fn is_valid_http_host(host: &str) -> bool {
    !host.is_empty() && (host.starts_with("https://") || host.starts_with("http://"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const SAMPLE_LIVE_JSON: &str = r#"{
        "version": "2.0",
        "generated": 1735448400,
        "host": "https://tilecache.rainviewer.com/",
        "radar": {
            "past": [
                { "time": 1735444800, "path": "/v2/radar/1735444800" },
                { "time": 1735441200, "path": "/v2/radar/1735441200" },
                { "time": 1735448400, "path": "/v2/radar/1735448400" }
            ],
            "nowcast": []
        }
    }"#;

    #[test]
    fn parses_valid_live_manifest_and_builds_tile_urls() {
        let fetched_at = "2026-07-01T12:00:00Z".to_string();
        let manifest =
            parse_manifest_json(SAMPLE_LIVE_JSON, false, fetched_at.clone()).expect("valid JSON");

        assert_eq!(manifest.provider, "rainviewer");
        assert_eq!(manifest.attribution, "Weather Radar by RainViewer");
        assert_eq!(manifest.host, "https://tilecache.rainviewer.com");
        assert_eq!(manifest.generated_at, 1735448400);
        assert_eq!(manifest.max_zoom, 7);
        assert!(!manifest.has_nowcast);
        assert_eq!(manifest.free_tier_notice, RAINVIEWER_FREE_TIER_NOTICE);
        assert!(!manifest.from_cache);
        assert_eq!(manifest.fetched_at, fetched_at);
        assert_eq!(manifest.past_frames.len(), 3);

        // Frames are sorted chronologically
        assert_eq!(manifest.past_frames[0].time, 1735441200);
        assert_eq!(manifest.past_frames[1].time, 1735444800);
        assert_eq!(manifest.past_frames[2].time, 1735448400);
        assert_eq!(
            manifest.past_frames[0].tile_url_template,
            "https://tilecache.rainviewer.com/v2/radar/1735441200/256/{z}/{x}/{y}/2/1_1.png"
        );
    }

    #[test]
    fn parses_cached_raw_manifest_with_cache_flag() {
        let manifest = parse_manifest_json(
            SAMPLE_LIVE_JSON,
            true,
            "2026-07-01T11:55:00Z".to_string(),
        )
        .expect("cached manifest should parse");

        assert!(manifest.from_cache);
        assert_eq!(manifest.fetched_at, "2026-07-01T11:55:00Z");
        assert_eq!(manifest.past_frames.len(), 3);
    }

    #[test]
    fn parses_manifest_when_nowcast_is_absent_or_null() {
        let json_without_nowcast = r#"{
            "version": "2.0",
            "generated": 1735448400,
            "host": "https://tilecache.rainviewer.com",
            "radar": {
                "past": [
                    { "time": 1735448400, "path": "/v2/radar/1735448400" }
                ]
            }
        }"#;
        let manifest = parse_manifest_json(
            json_without_nowcast,
            false,
            "2026-07-01T12:00:00Z".to_string(),
        )
        .expect("missing nowcast should still parse");
        assert!(!manifest.has_nowcast);

        let json_null_nowcast = r#"{
            "generated": 1735448400,
            "host": "https://tilecache.rainviewer.com",
            "radar": {
                "past": [
                    { "time": 1735448400, "path": "/v2/radar/1735448400" }
                ],
                "nowcast": null
            }
        }"#;
        let manifest_null = parse_manifest_json(
            json_null_nowcast,
            false,
            "2026-07-01T12:00:00Z".to_string(),
        )
        .expect("null nowcast should still parse");
        assert!(!manifest_null.has_nowcast);
    }

    #[test]
    fn detects_non_empty_nowcast_without_fabricating_past_frames() {
        let json = r#"{
            "version": "2.0",
            "generated": 1735448400,
            "host": "https://tilecache.rainviewer.com",
            "radar": {
                "past": [
                    { "time": 1735448400, "path": "/v2/radar/1735448400" }
                ],
                "nowcast": [
                    { "time": 1735449000, "path": "/v2/radar/nowcast_1" }
                ]
            }
        }"#;

        let manifest =
            parse_manifest_json(json, false, "2026-07-01T12:00:00Z".to_string()).unwrap();
        assert!(manifest.has_nowcast);
        assert_eq!(manifest.past_frames.len(), 1);
    }

    #[test]
    fn rejects_empty_past_frames() {
        let empty_past_json = r#"{
            "version": "2.0",
            "generated": 1735448400,
            "host": "https://tilecache.rainviewer.com",
            "radar": {
                "past": [],
                "nowcast": []
            }
        }"#;

        let err = parse_manifest_json(empty_past_json, false, "2026-07-01T12:00:00Z".to_string())
            .expect_err("empty past must fail");
        assert!(matches!(err, AppError::ExternalService(_)));
    }

    #[test]
    fn rejects_invalid_host_and_malformed_json() {
        let bad_host = r#"{
            "generated": 1735448400,
            "host": "",
            "radar": {
                "past": [{ "time": 1735448400, "path": "/v2/radar/1735448400" }]
            }
        }"#;
        let err = parse_manifest_json(bad_host, false, "2026-07-01T12:00:00Z".to_string())
            .expect_err("empty host must fail");
        assert!(matches!(err, AppError::ExternalService(_)));

        let err_malformed =
            parse_manifest_json("{invalid json", false, "2026-07-01T12:00:00Z".to_string())
                .expect_err("malformed json must fail");
        assert!(matches!(err_malformed, AppError::ExternalService(_)));
    }

    #[test]
    fn parses_serialized_radar_manifest_cache_cleanly() {
        let live = parse_manifest_json(
            SAMPLE_LIVE_JSON,
            false,
            "2026-07-01T12:00:00Z".to_string(),
        )
        .unwrap();
        let serialized = serde_json::to_string(&live).unwrap();

        let from_cache = parse_manifest_json(
            &serialized,
            true,
            "2026-07-01T12:05:00Z".to_string(),
        )
        .expect("serialized RadarManifest cache should deserialize");

        assert!(from_cache.from_cache);
        assert_eq!(from_cache.fetched_at, "2026-07-01T12:05:00Z");
        assert_eq!(from_cache.past_frames.len(), 3);
    }

    async fn spawn_single_response_server(status_line: &str, body: &str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let response = format!(
            "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );

        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf).await;
                let _ = stream.write_all(response.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });

        format!("http://{addr}/public/weather-maps.json")
    }

    #[tokio::test]
    async fn fetch_manifest_handles_http_200_and_http_error() {
        let ok_url = spawn_single_response_server("200 OK", SAMPLE_LIVE_JSON).await;
        let provider = RainViewerProvider::with_endpoint(ok_url);
        let manifest = provider.fetch_manifest().await.expect("HTTP 200 should succeed");
        assert_eq!(manifest.past_frames.len(), 3);
        assert!(!manifest.from_cache);

        let err_url = spawn_single_response_server("503 Service Unavailable", "unavailable").await;
        let err_provider = RainViewerProvider::with_endpoint(err_url);
        let err = err_provider
            .fetch_manifest()
            .await
            .expect_err("HTTP 503 must return ExternalService error");
        assert!(matches!(err, AppError::ExternalService(_)));
    }
}
