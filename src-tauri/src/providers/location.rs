use std::time::Duration;

use serde::Deserialize;

use crate::error::{AppError, AppResult};
use crate::models::AutoLocationResult;
use crate::providers::open_meteo::{format_coord, USER_AGENT};

pub const DEFAULT_REVERSE_GEOCODE_BASE: &str =
    "https://api.bigdatacloud.net/data/reverse-geocode-client";
pub const REVERSE_GEOCODE_TIMEOUT_SECS: u64 = 8;
pub const WINDOWS_GEOLOCATION_TIMEOUT_SECS: u64 = 15;

#[derive(Debug, Clone)]
pub struct LocationProvider {
    client: reqwest::Client,
    reverse_geocode_base: String,
}

impl Default for LocationProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl LocationProvider {
    pub fn new() -> Self {
        Self::with_reverse_geocode_base(DEFAULT_REVERSE_GEOCODE_BASE)
    }

    pub fn with_reverse_geocode_base(reverse_geocode_base: impl Into<String>) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REVERSE_GEOCODE_TIMEOUT_SECS))
            .user_agent(USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            reverse_geocode_base: reverse_geocode_base.into(),
        }
    }

    /// Detects the user's current position using the native Windows Geolocation API.
    /// Must ONLY be called when the user explicitly triggers auto-location.
    pub async fn detect_location(&self) -> AppResult<AutoLocationResult> {
        let (lat, lon, accuracy_meters) = detect_platform_coordinates().await?;
        Ok(self.reverse_geocode_with_fallback(lat, lon, accuracy_meters).await)
    }

    pub(crate) async fn reverse_geocode_with_fallback(
        &self,
        lat: f64,
        lon: f64,
        accuracy_meters: Option<f64>,
    ) -> AutoLocationResult {
        match self.try_reverse_geocode(lat, lon, accuracy_meters).await {
            Ok(result) => result,
            Err(err) => {
                tracing::warn!(
                    "Reverse geocoding failed for ({:.2}, {:.2}), using coordinate fallback: {}",
                    lat,
                    lon,
                    err
                );
                fallback_location_result(lat, lon, accuracy_meters)
            }
        }
    }

    async fn try_reverse_geocode(
        &self,
        lat: f64,
        lon: f64,
        accuracy_meters: Option<f64>,
    ) -> AppResult<AutoLocationResult> {
        let lat_str = format_coord(lat);
        let lon_str = format_coord(lon);

        let response = self
            .client
            .get(&self.reverse_geocode_base)
            .timeout(Duration::from_secs(REVERSE_GEOCODE_TIMEOUT_SECS))
            .query(&[
                ("latitude", lat_str.as_str()),
                ("longitude", lon_str.as_str()),
                ("localityLanguage", "zh"),
            ])
            .send()
            .await?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::ExternalService(format!(
                "逆地理编码服务返回 HTTP {}",
                status.as_u16()
            )));
        }

        let body = response.text().await?;
        parse_bigdatacloud_json(&body, lat, lon, accuracy_meters)
    }
}

#[cfg(windows)]
async fn detect_platform_coordinates() -> AppResult<(f64, f64, Option<f64>)> {
    use windows::Devices::Geolocation::{GeolocationAccessStatus, Geolocator};
    use windows::Foundation::TimeSpan;

    let handle = tokio::task::spawn_blocking(move || -> AppResult<(f64, f64, Option<f64>)> {
        let access_status = Geolocator::RequestAccessAsync()
            .map_err(|e| AppError::Location(format!("无法请求 Windows 定位权限: {}", e)))?
            .get()
            .map_err(|e| AppError::Location(format!("获取 Windows 定位权限失败: {}", e)))?;

        match access_status {
            GeolocationAccessStatus::Allowed => {}
            GeolocationAccessStatus::Denied => {
                return Err(AppError::Location(
                    "Windows 定位权限被拒绝，请在 Windows 设置 > 隐私和安全性 > 位置 中开启桌面应用定位权限，或使用手动搜索城市。"
                        .to_string(),
                ));
            }
            GeolocationAccessStatus::Unspecified => {
                return Err(AppError::Location(
                    "Windows 定位权限未明确授权，请在 Windows 设置 > 隐私和安全性 > 位置 中开启定位服务，或使用手动搜索城市。"
                        .to_string(),
                ));
            }
            _ => {
                return Err(AppError::Location(
                    "无法识别 Windows 定位权限状态，请使用手动搜索城市。".to_string(),
                ));
            }
        }

        let geolocator = Geolocator::new()
            .map_err(|e| AppError::Location(format!("初始化 Windows 定位器失败: {}", e)))?;

        // WinRT TimeSpan uses 100-nanosecond ticks: allow up to 60s cached fix and 15s timeout.
        let max_age = TimeSpan {
            Duration: 60 * 10_000_000,
        };
        let timeout = TimeSpan {
            Duration: (WINDOWS_GEOLOCATION_TIMEOUT_SECS as i64) * 10_000_000,
        };

        let geoposition = geolocator
            .GetGeopositionAsyncWithAgeAndTimeout(max_age, timeout)
            .map_err(|e| AppError::Location(format!("发起 Windows 定位请求失败: {}", e)))?
            .get()
            .map_err(|e| {
                AppError::Location(format!(
                    "Windows 定位未能获取到当前位置，请确认系统位置服务已开启，或使用手动搜索城市。({})",
                    e
                ))
            })?;

        let coordinate = geoposition
            .Coordinate()
            .map_err(|e| AppError::Location(format!("读取定位坐标失败: {}", e)))?;
        let point = coordinate
            .Point()
            .map_err(|e| AppError::Location(format!("读取地理坐标点失败: {}", e)))?;
        let position = point
            .Position()
            .map_err(|e| AppError::Location(format!("读取经纬度信息失败: {}", e)))?;

        let lat = position.Latitude;
        let lon = position.Longitude;
        if !lat.is_finite()
            || !lon.is_finite()
            || !(-90.0..=90.0).contains(&lat)
            || !(-180.0..=180.0).contains(&lon)
        {
            return Err(AppError::Location(
                "Windows 定位返回了无效的经纬度坐标，请使用手动搜索城市。".to_string(),
            ));
        }

        let accuracy_meters = coordinate
            .Accuracy()
            .ok()
            .filter(|a| a.is_finite() && *a > 0.0);

        Ok((lat, lon, accuracy_meters))
    });

    match tokio::time::timeout(Duration::from_secs(WINDOWS_GEOLOCATION_TIMEOUT_SECS), handle).await
    {
        Ok(Ok(result)) => result,
        Ok(Err(join_err)) => Err(AppError::Location(format!(
            "Windows 定位后台任务异常中止: {}",
            join_err
        ))),
        Err(_) => Err(AppError::Location(
            "Windows 定位超时（15 秒），请检查系统位置服务是否开启，或使用手动搜索城市。"
                .to_string(),
        )),
    }
}

#[cfg(not(windows))]
async fn detect_platform_coordinates() -> AppResult<(f64, f64, Option<f64>)> {
    Err(AppError::Location(
        "当前平台暂不支持 Windows 原生定位服务".to_string(),
    ))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBigDataCloudResponse {
    city: Option<String>,
    locality: Option<String>,
    principal_subdivision: Option<String>,
    country_name: Option<String>,
    country_code: Option<String>,
    locality_info: Option<RawLocalityInfo>,
}

#[derive(Debug, Deserialize)]
struct RawLocalityInfo {
    informative: Option<Vec<RawInformativeItem>>,
}

#[derive(Debug, Deserialize)]
struct RawInformativeItem {
    name: Option<String>,
}

fn non_empty_trimmed(opt: Option<String>) -> Option<String> {
    opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn extract_iana_timezone(info: Option<&RawLocalityInfo>) -> Option<String> {
    let items = info?.informative.as_ref()?;
    for item in items {
        if let Some(name) = item.name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if name.parse::<chrono_tz::Tz>().is_ok() {
                return Some(name.to_string());
            }
        }
    }
    None
}

pub(crate) fn fallback_city_name(lat: f64, lon: f64) -> String {
    format!("定位点 ({:.2}°, {:.2}°)", lat, lon)
}

pub(crate) fn fallback_location_result(
    lat: f64,
    lon: f64,
    accuracy_meters: Option<f64>,
) -> AutoLocationResult {
    AutoLocationResult {
        latitude: lat,
        longitude: lon,
        accuracy_meters,
        city_name: fallback_city_name(lat, lon),
        admin1: String::new(),
        country: String::new(),
        country_code: String::new(),
        timezone: "auto".to_string(),
        source: "windows_geolocation_fallback".to_string(),
    }
}

pub(crate) fn parse_bigdatacloud_json(
    body: &str,
    lat: f64,
    lon: f64,
    accuracy_meters: Option<f64>,
) -> AppResult<AutoLocationResult> {
    let raw: RawBigDataCloudResponse = serde_json::from_str(body)?;

    let city = non_empty_trimmed(raw.city);
    let locality = non_empty_trimmed(raw.locality);
    let admin1 = non_empty_trimmed(raw.principal_subdivision);
    let country = non_empty_trimmed(raw.country_name).unwrap_or_default();
    let country_code = non_empty_trimmed(raw.country_code)
        .map(|c| c.to_uppercase())
        .unwrap_or_default();

    let city_name = city
        .or(locality)
        .or_else(|| admin1.clone())
        .unwrap_or_else(|| fallback_city_name(lat, lon));

    let timezone = extract_iana_timezone(raw.locality_info.as_ref())
        .unwrap_or_else(|| "auto".to_string());

    Ok(AutoLocationResult {
        latitude: lat,
        longitude: lon,
        accuracy_meters,
        city_name,
        admin1: admin1.unwrap_or_default(),
        country,
        country_code,
        timezone,
        source: "windows_geolocation".to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn test_parse_bigdatacloud_full_response() {
        let json = r#"{
            "latitude": 39.9042,
            "longitude": 116.4074,
            "countryName": "中华人民共和国",
            "countryCode": "cn",
            "principalSubdivision": "北京市",
            "city": "北京市",
            "locality": "东城区",
            "localityInfo": {
                "informative": [
                    { "name": "亚洲" },
                    { "name": "Asia/Shanghai" },
                    { "name": "100006" }
                ]
            }
        }"#;

        let res = parse_bigdatacloud_json(json, 39.9042, 116.4074, Some(45.0))
            .expect("BigDataCloud JSON should parse");
        assert_eq!(res.city_name, "北京市");
        assert_eq!(res.admin1, "北京市");
        assert_eq!(res.country, "中华人民共和国");
        assert_eq!(res.country_code, "CN");
        assert_eq!(res.timezone, "Asia/Shanghai");
        assert_eq!(res.accuracy_meters, Some(45.0));
        assert_eq!(res.source, "windows_geolocation");
    }

    #[test]
    fn test_parse_bigdatacloud_missing_city_falls_back_cleanly() {
        let json_locality = r#"{
            "city": "",
            "locality": "昌平区",
            "principalSubdivision": "北京市",
            "countryName": "中国",
            "countryCode": "CN"
        }"#;
        let res = parse_bigdatacloud_json(json_locality, 40.2207, 116.2312, None).unwrap();
        assert_eq!(res.city_name, "昌平区");
        assert_eq!(res.timezone, "auto");

        let json_empty = r#"{}"#;
        let res_empty = parse_bigdatacloud_json(json_empty, 39.9042, 116.4074, None).unwrap();
        assert_eq!(res_empty.city_name, "定位点 (39.90°, 116.41°)");
        assert_eq!(res_empty.timezone, "auto");
    }

    #[tokio::test]
    async fn test_reverse_geocode_graceful_fallback_on_http_error() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 1024];
            let _ = socket.read(&mut buf).await;
            let resp = "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = socket.write_all(resp.as_bytes()).await;
        });

        let provider =
            LocationProvider::with_reverse_geocode_base(format!("http://{}/reverse", addr));
        let res = provider
            .reverse_geocode_with_fallback(31.2304, 121.4737, Some(120.0))
            .await;

        server.await.unwrap();
        assert_eq!(res.city_name, "定位点 (31.23°, 121.47°)");
        assert_eq!(res.latitude, 31.2304);
        assert_eq!(res.longitude, 121.4737);
        assert_eq!(res.accuracy_meters, Some(120.0));
        assert_eq!(res.source, "windows_geolocation_fallback");
    }
}
