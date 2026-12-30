use std::collections::{HashMap, HashSet};
use std::time::Duration;

use chrono::{NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::{City, WeatherAlert};

pub const NWS_DEFAULT_BASE_URL: &str = "https://api.weather.gov";
pub const NWS_PROVIDER_ID: &str = "nws";
pub const NWS_PROVIDER_DISPLAY_NAME: &str = "美国国家气象局 (NWS)";
pub const NWS_USER_AGENT: &str = "(WeatherDesktop/1.0.0, https://weather-desktop.local)";
pub const NWS_ACCEPT_HEADER: &str = "application/geo+json";
pub const NWS_FALLBACK_SOURCE_URL: &str = "https://alerts.weather.gov";

pub const CMA_DEFAULT_BASE_URL: &str = "https://www.nmc.cn";
pub const CMA_PROVIDER_ID: &str = "cma";
pub const CMA_PROVIDER_DISPLAY_NAME: &str = "中国气象局 / 中央气象台 (CMA/NMC)";
pub const CMA_FALLBACK_SOURCE_URL: &str = "https://www.nmc.cn/publish/alarm.html";

pub const JMA_DEFAULT_BASE_URL: &str = "https://www.jma.go.jp";
pub const JMA_PROVIDER_ID: &str = "jma";
pub const JMA_PROVIDER_DISPLAY_NAME: &str = "日本气象厅 (JMA)";
pub const JMA_WARNING_PAGE_PREFIX: &str =
    "https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=";

pub const METEOALARM_DEFAULT_BASE_URL: &str = "https://feeds.meteoalarm.org";
pub const METEOALARM_PROVIDER_ID: &str = "meteoalarm";
pub const METEOALARM_PROVIDER_DISPLAY_NAME: &str = "欧洲气象预警网 (MeteoAlarm)";
pub const METEOALARM_FALLBACK_SOURCE_URL: &str = "https://meteoalarm.org";
const METEOALARM_NATIONAL_FALLBACK_LIMIT: usize = 5;

pub const UNSUPPORTED_PROVIDER_ID: &str = "unsupported";
pub const UNSUPPORTED_PROVIDER_NAME: &str = "暂不支持";
pub const UNSUPPORTED_REGION_NOTICE: &str = "当前地区暂未接入官方气象预警数据源（当前已接入：中国气象局 CMA、美国国家气象局 NWS、欧洲 MeteoAlarm、日本气象厅 JMA；架构支持继续扩展其他地区 Provider）。软件不会伪造任何预警信息。";

const ALERT_HTTP_TIMEOUT_SECS: u64 = 15;
const WEATHER_DESKTOP_USER_AGENT: &str =
    "WeatherDesktop/2.0.0 (+https://weather-desktop.local)";

#[async_trait::async_trait]
pub trait WeatherAlertProvider: Send + Sync {
    fn provider_id(&self) -> &'static str;
    fn provider_display_name(&self) -> &'static str;
    fn supports_location(&self, lat: f64, lon: f64, country_code: &str) -> bool;
    async fn fetch_alerts(&self, city_id: i64, lat: f64, lon: f64) -> AppResult<Vec<WeatherAlert>>;

    /// City-aware alert fetch allowing regional providers (CMA, JMA, MeteoAlarm)
    /// to match by city/province names, country code, and coordinates.
    /// Defaults to delegating to `fetch_alerts` for full backwards compatibility.
    async fn fetch_alerts_for_city(&self, city: &City) -> AppResult<Vec<WeatherAlert>> {
        self.fetch_alerts(city.id, city.latitude, city.longitude)
            .await
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertFetchOutcome {
    pub supported: bool,
    pub provider_id: String,
    pub provider_name: String,
    pub coverage_notice: String,
    pub alerts: Vec<WeatherAlert>,
}

// ============================================================================
// 1. US National Weather Service (NWS)
// ============================================================================

#[derive(Debug, Clone)]
pub struct NwsAlertProvider {
    client: reqwest::Client,
    base_url: String,
}

#[derive(Debug, Deserialize)]
struct NwsAlertCollection {
    #[serde(default)]
    features: Vec<NwsAlertFeature>,
}

#[derive(Debug, Deserialize)]
struct NwsAlertFeature {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    properties: Option<NwsAlertProperties>,
}

#[derive(Debug, Deserialize)]
struct NwsAlertProperties {
    #[serde(rename = "@id", default)]
    at_id: Option<String>,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    severity: Option<String>,
    #[serde(default)]
    urgency: Option<String>,
    #[serde(default)]
    certainty: Option<String>,
    #[serde(default)]
    event: Option<String>,
    #[serde(default)]
    headline: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    instruction: Option<String>,
    #[serde(rename = "areaDesc", default)]
    area_desc: Option<String>,
    #[serde(default)]
    effective: Option<String>,
    #[serde(default)]
    onset: Option<String>,
    #[serde(default)]
    expires: Option<String>,
    #[serde(default)]
    ends: Option<String>,
}

impl Default for NwsAlertProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl NwsAlertProvider {
    pub fn new() -> Self {
        Self::with_base_url(NWS_DEFAULT_BASE_URL.to_string())
    }

    pub fn with_base_url(base_url: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(ALERT_HTTP_TIMEOUT_SECS))
            .user_agent(NWS_USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { client, base_url }
    }

    pub fn is_us_country_code(country_code: &str) -> bool {
        let code = country_code.trim();
        code.eq_ignore_ascii_case("US")
            || code.eq_ignore_ascii_case("USA")
            || code.eq_ignore_ascii_case("PR")
            || code.eq_ignore_ascii_case("GU")
            || code.eq_ignore_ascii_case("VI")
            || code.eq_ignore_ascii_case("AS")
            || code.eq_ignore_ascii_case("MP")
    }

    pub fn is_in_us_bounding_boxes(lat: f64, lon: f64) -> bool {
        if !lat.is_finite() || !lon.is_finite() {
            return false;
        }
        // Contiguous US (CONUS)
        let in_conus = (24.3..=49.5).contains(&lat) && (-125.0..=-66.8).contains(&lon);
        // Alaska
        let in_alaska = (51.0..=71.5).contains(&lat) && (-179.9..=-129.9).contains(&lon);
        // Hawaii
        let in_hawaii = (18.8..=22.5).contains(&lat) && (-160.5..=-154.5).contains(&lon);
        // Puerto Rico & US Virgin Islands
        let in_pr_usvi = (17.5..=18.7).contains(&lat) && (-67.5..=-64.5).contains(&lon);

        in_conus || in_alaska || in_hawaii || in_pr_usvi
    }

    pub fn parse_geojson(
        json_str: &str,
        city_id: i64,
        fetched_at: String,
    ) -> AppResult<Vec<WeatherAlert>> {
        let collection: NwsAlertCollection = serde_json::from_str(json_str).map_err(|err| {
            AppError::ExternalService(format!("NWS 气象预警 GeoJSON 解析失败: {err}"))
        })?;

        let mut alerts = Vec::with_capacity(collection.features.len());
        for (idx, feature) in collection.features.into_iter().enumerate() {
            let Some(props) = feature.properties else {
                continue;
            };

            let event = clean_non_empty(props.event.as_deref())
                .unwrap_or_else(|| "Weather Alert".to_string());
            let headline =
                clean_non_empty(props.headline.as_deref()).unwrap_or_else(|| event.clone());
            let description = clean_non_empty(props.description.as_deref()).unwrap_or_default();
            let instruction = clean_non_empty(props.instruction.as_deref());
            let area_desc = clean_non_empty(props.area_desc.as_deref()).unwrap_or_default();

            let effective_at = clean_non_empty(props.effective.as_deref());
            let onset_at = clean_non_empty(props.onset.as_deref());
            let expires_at = clean_non_empty(props.expires.as_deref());
            let ends_at = clean_non_empty(props.ends.as_deref());

            let feature_id = clean_non_empty(feature.id.as_deref());
            let props_id = clean_non_empty(props.id.as_deref());
            let props_at_id = clean_non_empty(props.at_id.as_deref());

            let alert_uid = props_id
                .or_else(|| feature_id.clone())
                .or_else(|| props_at_id.clone())
                .unwrap_or_else(|| {
                    format!(
                        "nws:{city_id}:{}:{}:{idx}",
                        event,
                        effective_at
                            .as_deref()
                            .or(onset_at.as_deref())
                            .or(expires_at.as_deref())
                            .unwrap_or("unknown")
                    )
                });

            let source_url = feature_id
                .filter(|url| is_http_url(url))
                .or_else(|| props_at_id.filter(|url| is_http_url(url)))
                .unwrap_or_else(|| NWS_FALLBACK_SOURCE_URL.to_string());

            alerts.push(WeatherAlert {
                id: 0,
                alert_uid,
                city_id,
                provider: NWS_PROVIDER_ID.to_string(),
                severity: normalize_severity(props.severity.as_deref()),
                urgency: clean_non_empty(props.urgency.as_deref())
                    .unwrap_or_else(|| "Unknown".to_string()),
                certainty: clean_non_empty(props.certainty.as_deref())
                    .unwrap_or_else(|| "Unknown".to_string()),
                event,
                headline,
                description,
                instruction,
                area_desc,
                effective_at,
                onset_at,
                expires_at,
                ends_at,
                source_url: Some(source_url),
                status: "active".to_string(),
                notified_at: None,
                fetched_at: fetched_at.clone(),
            });
        }

        sort_alerts_standard(&mut alerts);
        Ok(alerts)
    }
}

#[async_trait::async_trait]
impl WeatherAlertProvider for NwsAlertProvider {
    fn provider_id(&self) -> &'static str {
        NWS_PROVIDER_ID
    }

    fn provider_display_name(&self) -> &'static str {
        NWS_PROVIDER_DISPLAY_NAME
    }

    fn supports_location(&self, lat: f64, lon: f64, country_code: &str) -> bool {
        let trimmed = country_code.trim();
        if Self::is_us_country_code(trimmed) {
            return true;
        }
        // When an explicit non-US 2-letter ISO country code is present (e.g. CA, MX, CN, JP),
        // avoid routing border cities such as Toronto or Monterrey to US NWS.
        if is_iso2_alpha(trimmed) {
            return false;
        }
        Self::is_in_us_bounding_boxes(lat, lon)
    }

    async fn fetch_alerts(&self, city_id: i64, lat: f64, lon: f64) -> AppResult<Vec<WeatherAlert>> {
        validate_coords(lat, lon)?;

        let url = format!(
            "{}/alerts/active?point={:.4},{:.4}",
            self.base_url.trim_end_matches('/'),
            lat,
            lon
        );

        let response = self
            .client
            .get(&url)
            .header(reqwest::header::USER_AGENT, NWS_USER_AGENT)
            .header(reqwest::header::ACCEPT, NWS_ACCEPT_HEADER)
            .send()
            .await
            .map_err(|err| {
                if err.is_timeout() {
                    AppError::ExternalService(format!("NWS 气象预警请求超时: {err}"))
                } else {
                    AppError::ExternalService(format!("NWS 气象预警请求失败: {err}"))
                }
            })?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::ExternalService(format!(
                "NWS 气象预警接口返回异常状态码: HTTP {}",
                status.as_u16()
            )));
        }

        let body = response.text().await.map_err(|err| {
            AppError::ExternalService(format!("读取 NWS 气象预警响应失败: {err}"))
        })?;

        let fetched_at = Utc::now().to_rfc3339();
        Self::parse_geojson(&body, city_id, fetched_at)
    }
}

// ============================================================================
// 2. China Meteorological Administration / National Meteorological Center (CMA/NMC)
// ============================================================================

#[derive(Debug, Clone)]
pub struct CmaAlertProvider {
    client: reqwest::Client,
    base_url: String,
}

#[derive(Debug, Deserialize)]
struct NmcAlarmResponse {
    #[serde(default)]
    data: Option<NmcAlarmData>,
}

#[derive(Debug, Deserialize)]
struct NmcAlarmData {
    #[serde(default)]
    page: Option<NmcAlarmPage>,
    #[serde(rename = "provinceAlarms", default)]
    province_alarms: Vec<NmcAlarmItem>,
}

#[derive(Debug, Deserialize)]
struct NmcAlarmPage {
    #[serde(default)]
    list: Vec<NmcAlarmItem>,
}

#[derive(Debug, Deserialize)]
struct NmcAlarmItem {
    #[serde(default)]
    alertid: Option<String>,
    #[serde(default)]
    issuetime: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

/// All 34 Chinese provincial-level divisions: (lowercase English/pinyin aliases, canonical Chinese name, centroid lat, centroid lon)
const CN_PROVINCE_DIVISIONS: &[(&[&str], &str, f64, f64)] = &[
    (&["beijing", "peking"], "北京", 39.9042, 116.4074),
    (&["tianjin"], "天津", 39.0842, 117.2009),
    (&["shanghai"], "上海", 31.2304, 121.4737),
    (&["chongqing"], "重庆", 29.5630, 106.5516),
    (&["hebei"], "河北", 38.0428, 114.5149),
    (&["shanxi"], "山西", 37.8706, 112.5489),
    (&["liaoning"], "辽宁", 41.8057, 123.4315),
    (&["jilin"], "吉林", 43.8171, 125.3235),
    (&["heilongjiang"], "黑龙江", 45.8038, 126.5350),
    (&["jiangsu"], "江苏", 32.0603, 118.7969),
    (&["zhejiang"], "浙江", 30.2741, 120.1551),
    (&["anhui"], "安徽", 31.8206, 117.2272),
    (&["fujian"], "福建", 26.0745, 119.2965),
    (&["jiangxi"], "江西", 28.6820, 115.8579),
    (&["shandong"], "山东", 36.6512, 117.1201),
    (&["henan"], "河南", 34.7466, 113.6254),
    (&["hubei"], "湖北", 30.5928, 114.3055),
    (&["hunan"], "湖南", 28.2282, 112.9388),
    (&["guangdong", "canton"], "广东", 23.1291, 113.2644),
    (&["hainan"], "海南", 20.0440, 110.1999),
    (&["sichuan"], "四川", 30.5728, 104.0668),
    (&["guizhou"], "贵州", 26.6470, 106.6302),
    (&["yunnan"], "云南", 25.0389, 102.7183),
    (&["shaanxi"], "陕西", 34.3416, 108.9398),
    (&["gansu"], "甘肃", 36.0611, 103.8343),
    (&["qinghai"], "青海", 36.6171, 101.7782),
    (
        &["inner mongolia", "nei mongol", "neimenggu"],
        "内蒙古",
        40.8414,
        111.7519,
    ),
    (&["guangxi"], "广西", 22.8170, 108.3665),
    (&["tibet", "xizang"], "西藏", 29.6500, 91.1000),
    (&["ningxia"], "宁夏", 38.4872, 106.2309),
    (&["xinjiang"], "新疆", 43.8256, 87.6168),
    (&["hong kong", "hongkong"], "香港", 22.3193, 114.1694),
    (&["macau", "macao"], "澳门", 22.1987, 113.5439),
    (&["taiwan"], "台湾", 25.0330, 121.5654),
];

/// Major Chinese cities English -> Chinese name mapping for cities stored without Chinese `local_name`.
const CN_MAJOR_CITY_NAMES: &[(&str, &str)] = &[
    ("guangzhou", "广州"),
    ("shenzhen", "深圳"),
    ("chengdu", "成都"),
    ("hangzhou", "杭州"),
    ("wuhan", "武汉"),
    ("xi'an", "西安"),
    ("xian", "西安"),
    ("nanjing", "南京"),
    ("suzhou", "苏州"),
    ("qingdao", "青岛"),
    ("dalian", "大连"),
    ("xiamen", "厦门"),
    ("harbin", "哈尔滨"),
    ("kunming", "昆明"),
    ("changsha", "长沙"),
    ("zhengzhou", "郑州"),
    ("jinan", "济南"),
    ("hefei", "合肥"),
    ("fuzhou", "福州"),
    ("shenyang", "沈阳"),
    ("changchun", "长春"),
    ("nanchang", "南昌"),
    ("nanning", "南宁"),
    ("guiyang", "贵阳"),
    ("lanzhou", "兰州"),
    ("taiyuan", "太原"),
    ("shijiazhuang", "石家庄"),
    ("haikou", "海口"),
    ("sanya", "三亚"),
    ("urumqi", "乌鲁木齐"),
    ("ürümqi", "乌鲁木齐"),
    ("lhasa", "拉萨"),
    ("xining", "西宁"),
    ("yinchuan", "银川"),
    ("hohhot", "呼和浩特"),
    ("ningbo", "宁波"),
    ("wuxi", "无锡"),
    ("zhuhai", "珠海"),
    ("dongguan", "东莞"),
    ("foshan", "佛山"),
    ("qujing", "曲靖"),
    ("bijie", "毕节"),
    ("zunyi", "遵义"),
];

impl Default for CmaAlertProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl CmaAlertProvider {
    pub fn new() -> Self {
        Self::with_base_url(CMA_DEFAULT_BASE_URL.to_string())
    }

    pub fn with_base_url(base_url: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(ALERT_HTTP_TIMEOUT_SECS))
            .user_agent(WEATHER_DESKTOP_USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { client, base_url }
    }

    pub fn is_cn_country_code(country_code: &str) -> bool {
        let code = country_code.trim();
        code.eq_ignore_ascii_case("CN") || code.eq_ignore_ascii_case("CHN")
    }

    pub fn is_in_mainland_china_bbox(lat: f64, lon: f64) -> bool {
        if !lat.is_finite() || !lon.is_finite() {
            return false;
        }
        (18.0..=53.6).contains(&lat) && (73.5..=135.1).contains(&lon)
    }

    /// Maps an English or pinyin Chinese province/municipality/city name to its canonical Chinese name.
    pub fn map_english_region_to_zh(name: &str) -> Option<&'static str> {
        let cleaned = normalize_cn_english_key(name);
        if cleaned.is_empty() {
            return None;
        }

        for (aliases, zh_name, _, _) in CN_PROVINCE_DIVISIONS {
            for alias in *aliases {
                if cleaned == *alias {
                    return Some(*zh_name);
                }
            }
        }

        for (en_city, zh_city) in CN_MAJOR_CITY_NAMES {
            if cleaned == *en_city {
                return Some(*zh_city);
            }
        }

        None
    }

    /// Resolves the nearest Chinese provincial division from coordinates (fallback for `fetch_alerts`).
    pub fn nearest_province_zh(lat: f64, lon: f64) -> &'static str {
        let mut best_name = "北京";
        let mut best_dist = f64::INFINITY;
        for &(_, zh_name, p_lat, p_lon) in CN_PROVINCE_DIVISIONS {
            let dist = approx_deg_dist_sq(lat, lon, p_lat, p_lon);
            if dist < best_dist {
                best_dist = dist;
                best_name = zh_name;
            }
        }
        best_name
    }

    /// Maps Chinese color level in CMA warning title to CAP standard severity.
    pub fn map_title_color_to_severity(title: &str) -> &'static str {
        if title.contains("红色") {
            "Extreme"
        } else if title.contains("橙色") {
            "Severe"
        } else if title.contains("黄色") {
            "Moderate"
        } else if title.contains("蓝色") {
            "Minor"
        } else {
            "Moderate"
        }
    }

    /// Collects `(exact_city_tokens, broad_province_tokens)` in Chinese for matching CMA alert titles.
    pub fn collect_match_tokens(city: &City) -> (Vec<String>, Vec<String>) {
        let mut exact = Vec::new();
        let mut broad = Vec::new();

        if let Some(local_name) = city.local_name.as_deref() {
            push_cn_tokens_from_field(local_name, &mut exact);
        }
        push_cn_tokens_from_field(&city.name, &mut exact);
        push_cn_tokens_from_field(&city.admin1, &mut broad);

        // Deduplicate preserving order
        let exact = dedup_strings(exact);
        let broad = dedup_strings(broad);
        (exact, broad)
    }

    pub fn parse_nmc_json(
        json_str: &str,
        city: &City,
        fetched_at: String,
    ) -> AppResult<Vec<WeatherAlert>> {
        let (exact_tokens, broad_tokens) = Self::collect_match_tokens(city);
        Self::parse_nmc_json_for_tokens(
            json_str,
            city.id,
            &exact_tokens,
            &broad_tokens,
            fetched_at,
        )
    }

    fn parse_nmc_json_for_tokens(
        json_str: &str,
        city_id: i64,
        exact_tokens: &[String],
        broad_tokens: &[String],
        fetched_at: String,
    ) -> AppResult<Vec<WeatherAlert>> {
        let parsed: NmcAlarmResponse = serde_json::from_str(json_str).map_err(|err| {
            AppError::ExternalService(format!("中国气象局 (CMA/NMC) 预警 JSON 解析失败: {err}"))
        })?;

        let Some(data) = parsed.data else {
            return Ok(Vec::new());
        };

        if exact_tokens.is_empty() && broad_tokens.is_empty() {
            return Ok(Vec::new());
        }

        // Combine provinceAlarms first (provincial-level warnings), followed by page.list
        let combined_items = data
            .province_alarms
            .into_iter()
            .chain(data.page.map(|p| p.list).unwrap_or_default());

        let mut seen_uids = HashSet::new();
        let mut matched: Vec<(bool, WeatherAlert)> = Vec::new();

        for (idx, item) in combined_items.enumerate() {
            let Some(title) = clean_non_empty(item.title.as_deref()) else {
                continue;
            };

            let is_exact = exact_tokens.iter().any(|tok| title.contains(tok.as_str()));
            let is_broad = broad_tokens.iter().any(|tok| title.contains(tok.as_str()));
            if !is_exact && !is_broad {
                continue;
            }

            let alert_uid = match clean_non_empty(item.alertid.as_deref()) {
                Some(id) => format!("cma:{id}"),
                None => format!("cma:{city_id}:{title}:{idx}"),
            };

            if !seen_uids.insert(alert_uid.clone()) {
                continue;
            }

            let severity = Self::map_title_color_to_severity(&title).to_string();
            let (urgency, certainty) = match severity.as_str() {
                "Extreme" => ("Immediate", "Observed"),
                "Severe" => ("Immediate", "Likely"),
                _ => ("Expected", "Likely"),
            };

            let (area_desc, event) = split_cma_title(&title);
            let raw_issue_time = clean_non_empty(item.issuetime.as_deref());
            let effective_at = raw_issue_time
                .as_deref()
                .and_then(normalize_cma_timestamp);

            let source_url = resolve_cma_source_url(item.url.as_deref());

            let description = match raw_issue_time.as_deref() {
                Some(ts) => format!(
                    "{title}（发布时间：{ts}，数据来源：中国气象局中央气象台 NMC 官方预警接口）。点击「官方来源」查看完整预警正文与防御指南。"
                ),
                None => format!(
                    "{title}（数据来源：中国气象局中央气象台 NMC 官方预警接口）。点击「官方来源」查看完整预警正文与防御指南。"
                ),
            };

            matched.push((
                is_exact,
                WeatherAlert {
                    id: 0,
                    alert_uid,
                    city_id,
                    provider: CMA_PROVIDER_ID.to_string(),
                    severity,
                    urgency: urgency.to_string(),
                    certainty: certainty.to_string(),
                    event,
                    headline: title,
                    description,
                    instruction: None,
                    area_desc,
                    effective_at,
                    onset_at: None,
                    expires_at: None,
                    ends_at: None,
                    source_url: Some(source_url),
                    status: "active".to_string(),
                    notified_at: None,
                    fetched_at: fetched_at.clone(),
                },
            ));
        }

        matched.sort_by(|(a_exact, a), (b_exact, b)| {
            severity_rank(&b.severity)
                .cmp(&severity_rank(&a.severity))
                .then_with(|| b_exact.cmp(a_exact))
                .then_with(|| b.effective_at.cmp(&a.effective_at))
                .then_with(|| a.event.cmp(&b.event))
        });

        Ok(matched.into_iter().map(|(_, alert)| alert).collect())
    }

    async fn fetch_nmc_body(&self) -> AppResult<String> {
        let url = format!(
            "{}/rest/findAlarm?pageNo=1&pageSize=100",
            self.base_url.trim_end_matches('/')
        );

        let response = self
            .client
            .get(&url)
            .header(reqwest::header::USER_AGENT, WEATHER_DESKTOP_USER_AGENT)
            .header(reqwest::header::ACCEPT, "application/json, */*")
            .send()
            .await
            .map_err(|err| {
                if err.is_timeout() {
                    AppError::ExternalService(format!("中国气象局 (CMA/NMC) 预警请求超时: {err}"))
                } else {
                    AppError::ExternalService(format!("中国气象局 (CMA/NMC) 预警请求失败: {err}"))
                }
            })?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::ExternalService(format!(
                "中国气象局 (CMA/NMC) 预警接口返回异常状态码: HTTP {}",
                status.as_u16()
            )));
        }

        response.text().await.map_err(|err| {
            AppError::ExternalService(format!("读取中国气象局 (CMA/NMC) 预警响应失败: {err}"))
        })
    }
}

#[async_trait::async_trait]
impl WeatherAlertProvider for CmaAlertProvider {
    fn provider_id(&self) -> &'static str {
        CMA_PROVIDER_ID
    }

    fn provider_display_name(&self) -> &'static str {
        CMA_PROVIDER_DISPLAY_NAME
    }

    fn supports_location(&self, lat: f64, lon: f64, country_code: &str) -> bool {
        let trimmed = country_code.trim();
        if Self::is_cn_country_code(trimmed) {
            return true;
        }
        if is_iso2_alpha(trimmed) {
            return false;
        }
        Self::is_in_mainland_china_bbox(lat, lon)
    }

    async fn fetch_alerts(&self, city_id: i64, lat: f64, lon: f64) -> AppResult<Vec<WeatherAlert>> {
        validate_coords(lat, lon)?;
        let body = self.fetch_nmc_body().await?;
        let fetched_at = Utc::now().to_rfc3339();
        let province = Self::nearest_province_zh(lat, lon).to_string();
        Self::parse_nmc_json_for_tokens(&body, city_id, &[], &[province], fetched_at)
    }

    async fn fetch_alerts_for_city(&self, city: &City) -> AppResult<Vec<WeatherAlert>> {
        validate_coords(city.latitude, city.longitude)?;
        let body = self.fetch_nmc_body().await?;
        let fetched_at = Utc::now().to_rfc3339();
        let (exact_tokens, mut broad_tokens) = Self::collect_match_tokens(city);
        if exact_tokens.is_empty() && broad_tokens.is_empty() {
            broad_tokens.push(Self::nearest_province_zh(city.latitude, city.longitude).to_string());
        }
        Self::parse_nmc_json_for_tokens(&body, city.id, &exact_tokens, &broad_tokens, fetched_at)
    }
}

fn normalize_cn_english_key(raw: &str) -> String {
    let mut s = raw.trim().to_ascii_lowercase();
    for suffix in [
        " special administrative region",
        " autonomous region",
        " municipality",
        " province",
        " prefecture",
        " city",
        " sar",
        " sheng",
        " shi",
    ] {
        if let Some(stripped) = s.strip_suffix(suffix) {
            s = stripped.trim().to_string();
        }
    }
    s
}

fn push_cn_tokens_from_field(raw: &str, out: &mut Vec<String>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return;
    }

    if trimmed.chars().any(is_cjk_char) {
        if trimmed.chars().count() >= 2 {
            out.push(trimmed.to_string());
        }
        if let Some(stripped) = strip_cn_admin_suffix(trimmed) {
            if stripped.chars().count() >= 2 {
                out.push(stripped.to_string());
            }
        }
    }

    if let Some(mapped) = CmaAlertProvider::map_english_region_to_zh(trimmed) {
        out.push(mapped.to_string());
    }
}

fn strip_cn_admin_suffix(name: &str) -> Option<&str> {
    const SUFFIXES: &[&str] = &[
        "特别行政区",
        "维吾尔自治区",
        "壮族自治区",
        "回族自治区",
        "自治区",
        "自治州",
        "地区",
        "省",
        "市",
        "盟",
        "州",
        "县",
        "区",
    ];
    for suffix in SUFFIXES {
        if let Some(stem) = name.strip_suffix(suffix) {
            if stem.chars().count() >= 2 {
                return Some(stem);
            }
        }
    }
    None
}

fn split_cma_title(title: &str) -> (String, String) {
    if let Some((issuer, event_part)) = title.split_once("发布") {
        let mut area = issuer.trim();
        for suffix in [
            "气象灾害防御指挥部",
            "气象服务中心",
            "气象台",
            "气象局",
        ] {
            if let Some(stripped) = area.strip_suffix(suffix) {
                area = stripped.trim();
                break;
            }
        }
        let area_desc = if area.is_empty() {
            issuer.trim().to_string()
        } else {
            area.to_string()
        };
        let event = event_part.trim();
        let event_str = if event.is_empty() {
            title.to_string()
        } else {
            event.to_string()
        };
        (area_desc, event_str)
    } else {
        (String::new(), title.to_string())
    }
}

fn normalize_cma_timestamp(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    for fmt in [
        "%Y/%m/%d %H:%M:%S",
        "%Y/%m/%d %H:%M",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
    ] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(trimmed, fmt) {
            return Some(format!("{}+08:00", dt.format("%Y-%m-%dT%H:%M:%S")));
        }
    }
    Some(trimmed.to_string())
}

fn resolve_cma_source_url(raw_url: Option<&str>) -> String {
    let Some(url) = clean_non_empty(raw_url) else {
        return CMA_FALLBACK_SOURCE_URL.to_string();
    };
    if is_http_url(&url) {
        url
    } else if url.starts_with('/') {
        format!("{CMA_DEFAULT_BASE_URL}{url}")
    } else {
        format!("{CMA_DEFAULT_BASE_URL}/{url}")
    }
}

// ============================================================================
// 3. Japan Meteorological Agency (JMA)
// ============================================================================

#[derive(Debug, Clone, Copy)]
pub struct JmaOfficeInfo {
    pub code: &'static str,
    pub name_ja: &'static str,
    pub name_zh: &'static str,
    pub name_en: &'static str,
    pub lat: f64,
    pub lon: f64,
    pub single_office_prefecture: bool,
}

/// Complete official JMA warning office table covering all 47 Japanese prefectures
/// (including all 8 Hokkaido regional offices, Amami/Kagoshima, and 4 Okinawa island offices).
const JMA_OFFICES: &[JmaOfficeInfo] = &[
    // Hokkaido (8 offices)
    JmaOfficeInfo { code: "011000", name_ja: "宗谷地方", name_zh: "北海道·宗谷", name_en: "soya", lat: 45.41, lon: 141.67, single_office_prefecture: false },
    JmaOfficeInfo { code: "012000", name_ja: "上川・留萌地方", name_zh: "北海道·上川留萌", name_en: "kamikawa", lat: 43.77, lon: 142.37, single_office_prefecture: false },
    JmaOfficeInfo { code: "013000", name_ja: "網走・北見・紋別地方", name_zh: "北海道·网走北见", name_en: "abashiri", lat: 43.80, lon: 143.90, single_office_prefecture: false },
    JmaOfficeInfo { code: "014030", name_ja: "十勝地方", name_zh: "北海道·十胜", name_en: "tokachi", lat: 42.92, lon: 143.20, single_office_prefecture: false },
    JmaOfficeInfo { code: "014100", name_ja: "釧路・根室地方", name_zh: "北海道·钏路根室", name_en: "kushiro", lat: 43.00, lon: 144.38, single_office_prefecture: false },
    JmaOfficeInfo { code: "015000", name_ja: "胆振・日高地方", name_zh: "北海道·胆振日高", name_en: "iburi", lat: 42.50, lon: 141.60, single_office_prefecture: false },
    JmaOfficeInfo { code: "016000", name_ja: "石狩・空知・後志地方", name_zh: "北海道·札幌石狩", name_en: "sapporo", lat: 43.06, lon: 141.35, single_office_prefecture: false },
    JmaOfficeInfo { code: "017000", name_ja: "渡島・檜山地方", name_zh: "北海道·函馆渡岛", name_en: "hakodate", lat: 41.77, lon: 140.73, single_office_prefecture: false },
    // Tohoku (6)
    JmaOfficeInfo { code: "020000", name_ja: "青森県", name_zh: "青森县", name_en: "aomori", lat: 40.82, lon: 140.74, single_office_prefecture: true },
    JmaOfficeInfo { code: "030000", name_ja: "岩手県", name_zh: "岩手县", name_en: "iwate", lat: 39.70, lon: 141.15, single_office_prefecture: true },
    JmaOfficeInfo { code: "040000", name_ja: "宮城県", name_zh: "宫城县", name_en: "miyagi", lat: 38.27, lon: 140.87, single_office_prefecture: true },
    JmaOfficeInfo { code: "050000", name_ja: "秋田県", name_zh: "秋田县", name_en: "akita", lat: 39.72, lon: 140.10, single_office_prefecture: true },
    JmaOfficeInfo { code: "060000", name_ja: "山形県", name_zh: "山形县", name_en: "yamagata", lat: 38.24, lon: 140.36, single_office_prefecture: true },
    JmaOfficeInfo { code: "070000", name_ja: "福島県", name_zh: "福岛县", name_en: "fukushima", lat: 37.75, lon: 140.47, single_office_prefecture: true },
    // Kanto (7)
    JmaOfficeInfo { code: "080000", name_ja: "茨城県", name_zh: "茨城县", name_en: "ibaraki", lat: 36.34, lon: 140.45, single_office_prefecture: true },
    JmaOfficeInfo { code: "090000", name_ja: "栃木県", name_zh: "栃木县", name_en: "tochigi", lat: 36.57, lon: 139.88, single_office_prefecture: true },
    JmaOfficeInfo { code: "100000", name_ja: "群馬県", name_zh: "群马县", name_en: "gunma", lat: 36.39, lon: 139.06, single_office_prefecture: true },
    JmaOfficeInfo { code: "110000", name_ja: "埼玉県", name_zh: "埼玉县", name_en: "saitama", lat: 35.86, lon: 139.65, single_office_prefecture: true },
    JmaOfficeInfo { code: "120000", name_ja: "千葉県", name_zh: "千叶县", name_en: "chiba", lat: 35.61, lon: 140.12, single_office_prefecture: true },
    JmaOfficeInfo { code: "130000", name_ja: "東京都", name_zh: "东京都", name_en: "tokyo", lat: 35.69, lon: 139.69, single_office_prefecture: true },
    JmaOfficeInfo { code: "140000", name_ja: "神奈川県", name_zh: "神奈川县", name_en: "kanagawa", lat: 35.45, lon: 139.64, single_office_prefecture: true },
    // Chubu (9)
    JmaOfficeInfo { code: "150000", name_ja: "新潟県", name_zh: "新潟县", name_en: "niigata", lat: 37.90, lon: 139.02, single_office_prefecture: true },
    JmaOfficeInfo { code: "160000", name_ja: "富山県", name_zh: "富山县", name_en: "toyama", lat: 36.70, lon: 137.21, single_office_prefecture: true },
    JmaOfficeInfo { code: "170000", name_ja: "石川県", name_zh: "石川县", name_en: "ishikawa", lat: 36.59, lon: 136.63, single_office_prefecture: true },
    JmaOfficeInfo { code: "180000", name_ja: "福井県", name_zh: "福井县", name_en: "fukui", lat: 36.07, lon: 136.22, single_office_prefecture: true },
    JmaOfficeInfo { code: "190000", name_ja: "山梨県", name_zh: "山梨县", name_en: "yamanashi", lat: 35.66, lon: 138.57, single_office_prefecture: true },
    JmaOfficeInfo { code: "200000", name_ja: "長野県", name_zh: "长野县", name_en: "nagano", lat: 36.65, lon: 138.18, single_office_prefecture: true },
    JmaOfficeInfo { code: "210000", name_ja: "岐阜県", name_zh: "岐阜县", name_en: "gifu", lat: 35.39, lon: 136.72, single_office_prefecture: true },
    JmaOfficeInfo { code: "220000", name_ja: "静岡県", name_zh: "静冈县", name_en: "shizuoka", lat: 34.98, lon: 138.38, single_office_prefecture: true },
    JmaOfficeInfo { code: "230000", name_ja: "愛知県", name_zh: "爱知县", name_en: "aichi", lat: 35.18, lon: 136.91, single_office_prefecture: true },
    // Kansai (7)
    JmaOfficeInfo { code: "240000", name_ja: "三重県", name_zh: "三重县", name_en: "mie", lat: 34.73, lon: 136.51, single_office_prefecture: true },
    JmaOfficeInfo { code: "250000", name_ja: "滋賀県", name_zh: "滋贺县", name_en: "shiga", lat: 35.00, lon: 135.87, single_office_prefecture: true },
    JmaOfficeInfo { code: "260000", name_ja: "京都府", name_zh: "京都府", name_en: "kyoto", lat: 35.02, lon: 135.76, single_office_prefecture: true },
    JmaOfficeInfo { code: "270000", name_ja: "大阪府", name_zh: "大阪府", name_en: "osaka", lat: 34.69, lon: 135.50, single_office_prefecture: true },
    JmaOfficeInfo { code: "280000", name_ja: "兵庫県", name_zh: "兵库县", name_en: "hyogo", lat: 34.69, lon: 135.18, single_office_prefecture: true },
    JmaOfficeInfo { code: "290000", name_ja: "奈良県", name_zh: "奈良县", name_en: "nara", lat: 34.69, lon: 135.83, single_office_prefecture: true },
    JmaOfficeInfo { code: "300000", name_ja: "和歌山県", name_zh: "和歌山县", name_en: "wakayama", lat: 34.23, lon: 135.17, single_office_prefecture: true },
    // Chugoku (5)
    JmaOfficeInfo { code: "310000", name_ja: "鳥取県", name_zh: "鸟取县", name_en: "tottori", lat: 35.50, lon: 134.24, single_office_prefecture: true },
    JmaOfficeInfo { code: "320000", name_ja: "島根県", name_zh: "岛根县", name_en: "shimane", lat: 35.47, lon: 133.05, single_office_prefecture: true },
    JmaOfficeInfo { code: "330000", name_ja: "岡山県", name_zh: "冈山县", name_en: "okayama", lat: 34.66, lon: 133.93, single_office_prefecture: true },
    JmaOfficeInfo { code: "340000", name_ja: "広島県", name_zh: "广岛县", name_en: "hiroshima", lat: 34.40, lon: 132.46, single_office_prefecture: true },
    JmaOfficeInfo { code: "350000", name_ja: "山口県", name_zh: "山口县", name_en: "yamaguchi", lat: 34.19, lon: 131.47, single_office_prefecture: true },
    // Shikoku (4)
    JmaOfficeInfo { code: "360000", name_ja: "徳島県", name_zh: "德岛县", name_en: "tokushima", lat: 34.07, lon: 134.56, single_office_prefecture: true },
    JmaOfficeInfo { code: "370000", name_ja: "香川県", name_zh: "香川县", name_en: "kagawa", lat: 34.34, lon: 134.04, single_office_prefecture: true },
    JmaOfficeInfo { code: "380000", name_ja: "愛媛県", name_zh: "爱媛县", name_en: "ehime", lat: 33.84, lon: 132.77, single_office_prefecture: true },
    JmaOfficeInfo { code: "390000", name_ja: "高知県", name_zh: "高知县", name_en: "kochi", lat: 33.56, lon: 133.53, single_office_prefecture: true },
    // Kyushu & Okinawa (12 offices covering 8 prefectures)
    JmaOfficeInfo { code: "400000", name_ja: "福岡県", name_zh: "福冈县", name_en: "fukuoka", lat: 33.61, lon: 130.42, single_office_prefecture: true },
    JmaOfficeInfo { code: "410000", name_ja: "佐賀県", name_zh: "佐贺县", name_en: "saga", lat: 33.25, lon: 130.30, single_office_prefecture: true },
    JmaOfficeInfo { code: "420000", name_ja: "長崎県", name_zh: "长崎县", name_en: "nagasaki", lat: 32.74, lon: 129.87, single_office_prefecture: true },
    JmaOfficeInfo { code: "430000", name_ja: "熊本県", name_zh: "熊本县", name_en: "kumamoto", lat: 32.79, lon: 130.74, single_office_prefecture: true },
    JmaOfficeInfo { code: "440000", name_ja: "大分県", name_zh: "大分县", name_en: "oita", lat: 33.24, lon: 131.61, single_office_prefecture: true },
    JmaOfficeInfo { code: "450000", name_ja: "宮崎県", name_zh: "宫崎县", name_en: "miyazaki", lat: 31.91, lon: 131.42, single_office_prefecture: true },
    JmaOfficeInfo { code: "460100", name_ja: "鹿児島県", name_zh: "鹿儿岛县", name_en: "kagoshima", lat: 31.56, lon: 130.56, single_office_prefecture: false },
    JmaOfficeInfo { code: "460040", name_ja: "奄美地方", name_zh: "鹿儿岛·奄美", name_en: "amami", lat: 28.38, lon: 129.49, single_office_prefecture: false },
    JmaOfficeInfo { code: "471000", name_ja: "沖縄本島地方", name_zh: "冲绳本岛", name_en: "okinawa", lat: 26.21, lon: 127.68, single_office_prefecture: false },
    JmaOfficeInfo { code: "472000", name_ja: "大東島地方", name_zh: "冲绳·大东岛", name_en: "daitojima", lat: 25.83, lon: 131.23, single_office_prefecture: false },
    JmaOfficeInfo { code: "473000", name_ja: "宮古島地方", name_zh: "冲绳·宫古岛", name_en: "miyakojima", lat: 24.81, lon: 125.28, single_office_prefecture: false },
    JmaOfficeInfo { code: "474000", name_ja: "八重山地方", name_zh: "冲绳·八重山", name_en: "yaeyama", lat: 24.34, lon: 124.16, single_office_prefecture: false },
];

#[derive(Debug, Clone)]
pub struct JmaAlertProvider {
    client: reqwest::Client,
    base_url: String,
}

#[derive(Debug, Deserialize)]
struct JmaWarningResponse {
    #[serde(rename = "reportDatetime", default)]
    report_datetime: Option<String>,
    #[serde(rename = "publishingOffice", default)]
    publishing_office: Option<String>,
    #[serde(rename = "headlineText", default)]
    headline_text: Option<String>,
    #[serde(rename = "areaTypes", default)]
    area_types: Vec<JmaAreaType>,
}

#[derive(Debug, Deserialize)]
struct JmaAreaType {
    #[serde(default)]
    areas: Vec<JmaAreaEntry>,
}

#[derive(Debug, Deserialize)]
struct JmaAreaEntry {
    #[serde(default)]
    warnings: Vec<JmaWarningItem>,
}

#[derive(Debug, Deserialize)]
struct JmaWarningItem {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    status: Option<String>,
}

impl Default for JmaAlertProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl JmaAlertProvider {
    pub fn new() -> Self {
        Self::with_base_url(JMA_DEFAULT_BASE_URL.to_string())
    }

    pub fn with_base_url(base_url: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(ALERT_HTTP_TIMEOUT_SECS))
            .user_agent(WEATHER_DESKTOP_USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { client, base_url }
    }

    pub fn is_jp_country_code(country_code: &str) -> bool {
        let code = country_code.trim();
        code.eq_ignore_ascii_case("JP") || code.eq_ignore_ascii_case("JPN")
    }

    pub fn is_in_japan_bbox(lat: f64, lon: f64) -> bool {
        if !lat.is_finite() || !lon.is_finite() {
            return false;
        }
        (24.0..=46.0).contains(&lat) && (122.5..=146.0).contains(&lon)
    }

    /// Picks the nearest official JMA office code from coordinates.
    pub fn resolve_office(lat: f64, lon: f64) -> &'static JmaOfficeInfo {
        let mut best = &JMA_OFFICES[0];
        let mut best_dist = f64::INFINITY;
        for office in JMA_OFFICES {
            let dist = approx_deg_dist_sq(lat, lon, office.lat, office.lon);
            if dist < best_dist {
                best_dist = dist;
                best = office;
            }
        }
        best
    }

    /// Resolves the official JMA office for a `City`, preferring explicit single-office prefecture match
    /// when within proximity, and falling back to nearest coordinates (essential for Hokkaido/Okinawa/Amami).
    pub fn resolve_office_for_city(city: &City) -> &'static JmaOfficeInfo {
        let admin_norm = city
            .admin1
            .trim()
            .to_ascii_lowercase()
            .replace(" prefecture", "")
            .replace("-ken", "")
            .replace("-fu", "")
            .replace("-to", "");

        if !admin_norm.is_empty() {
            for office in JMA_OFFICES {
                if !office.single_office_prefecture {
                    continue;
                }
                let matched_en = admin_norm == office.name_en;
                let matched_ja_zh = city.admin1.trim() == office.name_ja
                    || city.admin1.trim() == office.name_zh;
                if (matched_en || matched_ja_zh)
                    && approx_deg_dist_sq(city.latitude, city.longitude, office.lat, office.lon)
                        < 6.25
                {
                    return office;
                }
            }
        }

        Self::resolve_office(city.latitude, city.longitude)
    }

    /// Maps an official JMA warning code (`02..08`, `10..27`, `32..38`) to `(severity, bilingual_event_name, urgency, certainty)`.
    pub fn map_warning_code(code: &str) -> (&'static str, String, &'static str, &'static str) {
        match code.trim() {
            // Special Emergency Warnings (特別警報 -> Extreme)
            "32" => ("Extreme", "暴风雪特别警报 (暴風雪特別警報)".to_string(), "Immediate", "Observed"),
            "33" => ("Extreme", "大雨特别警报 (大雨特別警報)".to_string(), "Immediate", "Observed"),
            "35" => ("Extreme", "暴风特别警报 (暴風特別警報)".to_string(), "Immediate", "Observed"),
            "36" => ("Extreme", "大雪特别警报 (大雪特別警報)".to_string(), "Immediate", "Observed"),
            "37" => ("Extreme", "大浪特别警报 (波浪特別警報)".to_string(), "Immediate", "Observed"),
            "38" => ("Extreme", "风暴潮特别警报 (高潮特別警報)".to_string(), "Immediate", "Observed"),
            // Warnings (警報 -> Severe)
            "02" => ("Severe", "暴风雪警报 (暴風雪警報)".to_string(), "Immediate", "Likely"),
            "03" => ("Severe", "大雨警报 (大雨警報)".to_string(), "Immediate", "Likely"),
            "04" => ("Severe", "洪水警报 (洪水警報)".to_string(), "Immediate", "Likely"),
            "05" => ("Severe", "暴风警报 (暴風警報)".to_string(), "Immediate", "Likely"),
            "06" => ("Severe", "大雪警报 (大雪警報)".to_string(), "Immediate", "Likely"),
            "07" => ("Severe", "大浪警报 (波浪警報)".to_string(), "Immediate", "Likely"),
            "08" => ("Severe", "风暴潮警报 (高潮警報)".to_string(), "Immediate", "Likely"),
            // Advisories (注意報 -> Moderate)
            "10" => ("Moderate", "大雨注意报 (大雨注意報)".to_string(), "Expected", "Likely"),
            "12" => ("Moderate", "大雪注意报 (大雪注意報)".to_string(), "Expected", "Likely"),
            "13" => ("Moderate", "风雪注意报 (風雪注意報)".to_string(), "Expected", "Likely"),
            "14" => ("Moderate", "雷电注意报 (雷注意報)".to_string(), "Expected", "Likely"),
            "15" => ("Moderate", "强风注意报 (強風注意報)".to_string(), "Expected", "Likely"),
            "16" => ("Moderate", "大浪注意报 (波浪注意報)".to_string(), "Expected", "Likely"),
            "17" => ("Moderate", "融雪注意报 (融雪注意報)".to_string(), "Expected", "Likely"),
            "18" => ("Moderate", "洪水注意报 (洪水注意報)".to_string(), "Expected", "Likely"),
            "19" => ("Moderate", "风暴潮注意报 (高潮注意報)".to_string(), "Expected", "Likely"),
            "20" => ("Moderate", "浓雾注意报 (濃霧注意報)".to_string(), "Expected", "Likely"),
            "21" => ("Moderate", "干燥注意报 (乾燥注意報)".to_string(), "Expected", "Likely"),
            "22" => ("Moderate", "雪崩注意报 (なだれ注意報)".to_string(), "Expected", "Likely"),
            "23" => ("Moderate", "低温注意报 (低温注意報)".to_string(), "Expected", "Likely"),
            "24" => ("Moderate", "霜冻注意报 (霜注意報)".to_string(), "Expected", "Likely"),
            "25" => ("Moderate", "结冰注意报 (着氷注意報)".to_string(), "Expected", "Likely"),
            "26" => ("Moderate", "积雪附着注意报 (着雪注意報)".to_string(), "Expected", "Likely"),
            "27" => ("Moderate", "其他气象注意报 (その他の注意報)".to_string(), "Expected", "Likely"),
            other => {
                let severity = match other.parse::<u32>() {
                    Ok(32..=38) => "Extreme",
                    Ok(2..=8) => "Severe",
                    _ => "Moderate",
                };
                (
                    severity,
                    format!("气象警报/注意报 (JMA Code {other})"),
                    "Expected",
                    "Likely",
                )
            }
        }
    }

    pub fn parse_warning_json(
        json_str: &str,
        city_id: i64,
        office: &JmaOfficeInfo,
        fetched_at: String,
    ) -> AppResult<Vec<WeatherAlert>> {
        let parsed: JmaWarningResponse = serde_json::from_str(json_str).map_err(|err| {
            AppError::ExternalService(format!("日本气象厅 (JMA) 预警 JSON 解析失败: {err}"))
        })?;

        let Some(primary_area_type) = parsed.area_types.first() else {
            return Ok(Vec::new());
        };

        // Collect strictly active warning codes ("発表" or "継続"), deduplicated by code
        let mut active_by_code: HashMap<String, String> = HashMap::new();
        for area in &primary_area_type.areas {
            for warning in &area.warnings {
                let status = warning.status.as_deref().map(str::trim).unwrap_or("");
                if status != "発表" && status != "継続" {
                    continue;
                }
                let Some(code) = clean_non_empty(warning.code.as_deref()) else {
                    continue;
                };
                active_by_code
                    .entry(code)
                    .and_modify(|existing| {
                        // Prefer "発表" (newly issued) over "継続" when multiple sub-areas report it
                        if existing != "発表" && status == "発表" {
                            *existing = status.to_string();
                        }
                    })
                    .or_insert_with(|| status.to_string());
            }
        }

        if active_by_code.is_empty() {
            return Ok(Vec::new());
        }

        let publishing_office = clean_non_empty(parsed.publishing_office.as_deref())
            .unwrap_or_else(|| "気象庁".to_string());
        let report_datetime = clean_non_empty(parsed.report_datetime.as_deref());
        let headline_text = clean_non_empty(parsed.headline_text.as_deref());
        let area_desc = format!("{}（{}）", office.name_zh, office.name_ja);
        let source_url = format!("{JMA_WARNING_PAGE_PREFIX}{}", office.code);

        let mut alerts = Vec::with_capacity(active_by_code.len());
        for (code, status_ja) in active_by_code {
            let (severity, event_name, urgency, certainty) = Self::map_warning_code(&code);
            let status_zh = if status_ja == "発表" {
                "新发布 · 発表"
            } else {
                "持续生效 · 継続"
            };
            let headline = format!("{publishing_office}：{event_name}（{status_zh}）");
            let description = match headline_text.as_deref() {
                Some(text) => text.to_string(),
                None => format!(
                    "{publishing_office}针对{area_desc}发布{event_name}（状态：{status_zh}）。"
                ),
            };

            alerts.push(WeatherAlert {
                id: 0,
                alert_uid: format!("jma:{}:{code}", office.code),
                city_id,
                provider: JMA_PROVIDER_ID.to_string(),
                severity: severity.to_string(),
                urgency: urgency.to_string(),
                certainty: certainty.to_string(),
                event: event_name,
                headline,
                description,
                instruction: None,
                area_desc: area_desc.clone(),
                effective_at: report_datetime.clone(),
                onset_at: None,
                expires_at: None,
                ends_at: None,
                source_url: Some(source_url.clone()),
                status: "active".to_string(),
                notified_at: None,
                fetched_at: fetched_at.clone(),
            });
        }

        sort_alerts_standard(&mut alerts);
        Ok(alerts)
    }

    async fn fetch_for_office(
        &self,
        city_id: i64,
        office: &JmaOfficeInfo,
    ) -> AppResult<Vec<WeatherAlert>> {
        let url = format!(
            "{}/bosai/warning/data/warning/{}.json",
            self.base_url.trim_end_matches('/'),
            office.code
        );

        let response = self
            .client
            .get(&url)
            .header(reqwest::header::USER_AGENT, WEATHER_DESKTOP_USER_AGENT)
            .header(reqwest::header::ACCEPT, "application/json, */*")
            .send()
            .await
            .map_err(|err| {
                if err.is_timeout() {
                    AppError::ExternalService(format!("日本气象厅 (JMA) 预警请求超时: {err}"))
                } else {
                    AppError::ExternalService(format!("日本气象厅 (JMA) 预警请求失败: {err}"))
                }
            })?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::ExternalService(format!(
                "日本气象厅 (JMA) 预警接口返回异常状态码: HTTP {}",
                status.as_u16()
            )));
        }

        let body = response.text().await.map_err(|err| {
            AppError::ExternalService(format!("读取日本气象厅 (JMA) 预警响应失败: {err}"))
        })?;

        let fetched_at = Utc::now().to_rfc3339();
        Self::parse_warning_json(&body, city_id, office, fetched_at)
    }
}

#[async_trait::async_trait]
impl WeatherAlertProvider for JmaAlertProvider {
    fn provider_id(&self) -> &'static str {
        JMA_PROVIDER_ID
    }

    fn provider_display_name(&self) -> &'static str {
        JMA_PROVIDER_DISPLAY_NAME
    }

    fn supports_location(&self, lat: f64, lon: f64, country_code: &str) -> bool {
        let trimmed = country_code.trim();
        if Self::is_jp_country_code(trimmed) {
            return true;
        }
        if is_iso2_alpha(trimmed) {
            return false;
        }
        Self::is_in_japan_bbox(lat, lon)
    }

    async fn fetch_alerts(&self, city_id: i64, lat: f64, lon: f64) -> AppResult<Vec<WeatherAlert>> {
        validate_coords(lat, lon)?;
        let office = Self::resolve_office(lat, lon);
        self.fetch_for_office(city_id, office).await
    }

    async fn fetch_alerts_for_city(&self, city: &City) -> AppResult<Vec<WeatherAlert>> {
        validate_coords(city.latitude, city.longitude)?;
        let office = Self::resolve_office_for_city(city);
        self.fetch_for_office(city.id, office).await
    }
}

// ============================================================================
// 4. Europe MeteoAlarm (Atom / CAP 1.2)
// ============================================================================

#[derive(Debug, Clone)]
pub struct MeteoAlarmProvider {
    client: reqwest::Client,
    base_url: String,
}

impl Default for MeteoAlarmProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl MeteoAlarmProvider {
    pub fn new() -> Self {
        Self::with_base_url(METEOALARM_DEFAULT_BASE_URL.to_string())
    }

    pub fn with_base_url(base_url: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(ALERT_HTTP_TIMEOUT_SECS))
            .user_agent(WEATHER_DESKTOP_USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { client, base_url }
    }

    /// Maps ISO-2 European country codes (39 official countries) to official MeteoAlarm Atom feed slugs.
    pub fn country_code_to_slug(country_code: &str) -> Option<&'static str> {
        match country_code.trim().to_ascii_uppercase().as_str() {
            "AD" => Some("andorra"),
            "AT" => Some("austria"),
            "BE" => Some("belgium"),
            "BA" => Some("bosnia-herzegovina"),
            "BG" => Some("bulgaria"),
            "HR" => Some("croatia"),
            "CY" => Some("cyprus"),
            "CZ" => Some("czechia"),
            "DK" => Some("denmark"),
            "EE" => Some("estonia"),
            "FI" => Some("finland"),
            "FR" => Some("france"),
            "DE" => Some("germany"),
            "GR" => Some("greece"),
            "HU" => Some("hungary"),
            "IS" => Some("iceland"),
            "IE" => Some("ireland"),
            "IL" => Some("israel"),
            "IT" => Some("italy"),
            "LV" => Some("latvia"),
            "LT" => Some("lithuania"),
            "LU" => Some("luxembourg"),
            "MT" => Some("malta"),
            "MD" => Some("moldova"),
            "ME" => Some("montenegro"),
            "NL" => Some("netherlands"),
            "NO" => Some("norway"),
            "PL" => Some("poland"),
            "PT" => Some("portugal"),
            "MK" => Some("republic-of-north-macedonia"),
            "RO" => Some("romania"),
            "RS" => Some("serbia"),
            "SK" => Some("slovakia"),
            "SI" => Some("slovenia"),
            "ES" => Some("spain"),
            "SE" => Some("sweden"),
            "CH" => Some("switzerland"),
            "UA" => Some("ukraine"),
            "GB" | "UK" => Some("united-kingdom"),
            _ => None,
        }
    }

    pub fn parse_atom_xml(
        xml_str: &str,
        city: &City,
        fetched_at: String,
    ) -> AppResult<Vec<WeatherAlert>> {
        let lower_head = xml_str.to_ascii_lowercase();
        if !lower_head.contains("<feed") && !lower_head.contains("<entry") {
            return Err(AppError::ExternalService(
                "MeteoAlarm Atom/CAP 1.2 XML 响应格式无效".to_string(),
            ));
        }

        let entries = split_xml_entries(xml_str);
        if entries.is_empty() {
            return Ok(Vec::new());
        }

        let match_tokens = collect_meteoalarm_tokens(city);
        let mut exact_matches: Vec<WeatherAlert> = Vec::new();
        let mut all_active: Vec<WeatherAlert> = Vec::new();

        for (idx, block) in entries.into_iter().enumerate() {
            // Skip non-actual CAP messages (e.g. Test / Exercise) and Cancel updates
            if let Some(cap_status) = extract_xml_tag(block, "cap:status") {
                if !cap_status.eq_ignore_ascii_case("actual") {
                    continue;
                }
            }
            if let Some(msg_type) = extract_xml_tag(block, "cap:message_type")
                .or_else(|| extract_xml_tag(block, "cap:msgType"))
            {
                if msg_type.eq_ignore_ascii_case("cancel") {
                    continue;
                }
            }

            let identifier = extract_xml_tag(block, "cap:identifier");
            let entry_id = extract_xml_tag(block, "id");
            let title = extract_xml_tag(block, "title");
            let event = extract_xml_tag(block, "cap:event")
                .or_else(|| title.clone())
                .unwrap_or_else(|| "Weather Alert".to_string());
            let headline = title.clone().unwrap_or_else(|| event.clone());

            let raw_severity = extract_xml_tag(block, "cap:severity");
            let mut severity = normalize_severity(raw_severity.as_deref());
            if severity == "Unknown" {
                severity = infer_meteoalarm_severity_from_title(&headline);
            }

            let urgency = extract_xml_tag(block, "cap:urgency")
                .unwrap_or_else(|| "Unknown".to_string());
            let certainty = extract_xml_tag(block, "cap:certainty")
                .unwrap_or_else(|| "Unknown".to_string());
            let area_desc = extract_xml_tag(block, "cap:areaDesc").unwrap_or_default();

            let effective_at = extract_xml_tag(block, "cap:effective")
                .or_else(|| extract_xml_tag(block, "cap:sent"))
                .or_else(|| extract_xml_tag(block, "published"))
                .or_else(|| extract_xml_tag(block, "updated"));
            let onset_at = extract_xml_tag(block, "cap:onset");
            let expires_at = extract_xml_tag(block, "cap:expires");

            let source_url = extract_xml_link_href(block)
                .unwrap_or_else(|| METEOALARM_FALLBACK_SOURCE_URL.to_string());

            let alert_uid = identifier
                .map(|id| format!("meteoalarm:{id}"))
                .or_else(|| entry_id.map(|id| format!("meteoalarm:{id}")))
                .unwrap_or_else(|| format!("meteoalarm:{}:{event}:{idx}", city.id));

            let description = if area_desc.is_empty() {
                format!("{headline}（数据来源：欧洲气象预警网 MeteoAlarm CAP 1.2 官方 Feed）。")
            } else {
                format!(
                    "{headline}。影响区域：{area_desc}（数据来源：欧洲气象预警网 MeteoAlarm CAP 1.2 官方 Feed）。"
                )
            };

            let alert = WeatherAlert {
                id: 0,
                alert_uid,
                city_id: city.id,
                provider: METEOALARM_PROVIDER_ID.to_string(),
                severity,
                urgency,
                certainty,
                event,
                headline,
                description,
                instruction: None,
                area_desc: area_desc.clone(),
                effective_at,
                onset_at,
                expires_at,
                ends_at: None,
                source_url: Some(source_url),
                status: "active".to_string(),
                notified_at: None,
                fetched_at: fetched_at.clone(),
            };

            let area_folded = fold_latin_lowercase(&area_desc);
            let is_city_match = !area_folded.is_empty()
                && match_tokens
                    .iter()
                    .any(|token| area_folded.contains(token.as_str()));

            if is_city_match {
                exact_matches.push(alert);
            } else {
                all_active.push(alert);
            }
        }

        if !exact_matches.is_empty() {
            sort_alerts_standard(&mut exact_matches);
            return Ok(dedup_alerts_by_uid(exact_matches));
        }

        // No exact sub-region match: keep up to 5 highest-severity active national alerts,
        // clearly labeled with their areaDesc.
        sort_alerts_standard(&mut all_active);
        let mut national = dedup_alerts_by_uid(all_active);
        national.truncate(METEOALARM_NATIONAL_FALLBACK_LIMIT);
        for alert in &mut national {
            if alert.area_desc.is_empty() {
                alert.area_desc = format!("{} (National)", city.country_code.to_ascii_uppercase());
            }
            alert.description = format!(
                "国家级高优先级预警参考（未在分区列表精确命中当前城市，影响区域：{}）。{}",
                alert.area_desc, alert.headline
            );
        }
        Ok(national)
    }
}

#[async_trait::async_trait]
impl WeatherAlertProvider for MeteoAlarmProvider {
    fn provider_id(&self) -> &'static str {
        METEOALARM_PROVIDER_ID
    }

    fn provider_display_name(&self) -> &'static str {
        METEOALARM_PROVIDER_DISPLAY_NAME
    }

    fn supports_location(&self, _lat: f64, _lon: f64, country_code: &str) -> bool {
        Self::country_code_to_slug(country_code).is_some()
    }

    async fn fetch_alerts(&self, _city_id: i64, lat: f64, lon: f64) -> AppResult<Vec<WeatherAlert>> {
        validate_coords(lat, lon)?;
        // MeteoAlarm Atom feeds are organized strictly by European country slug;
        // callers should invoke `fetch_alerts_for_city(&city)` with `city.country_code`.
        Ok(Vec::new())
    }

    async fn fetch_alerts_for_city(&self, city: &City) -> AppResult<Vec<WeatherAlert>> {
        validate_coords(city.latitude, city.longitude)?;
        let Some(slug) = Self::country_code_to_slug(&city.country_code) else {
            return Ok(Vec::new());
        };

        let url = format!(
            "{}/feeds/meteoalarm-legacy-atom-{slug}",
            self.base_url.trim_end_matches('/')
        );

        let response = self
            .client
            .get(&url)
            .header(reqwest::header::USER_AGENT, WEATHER_DESKTOP_USER_AGENT)
            .header(
                reqwest::header::ACCEPT,
                "application/atom+xml, application/xml, text/xml, */*",
            )
            .send()
            .await
            .map_err(|err| {
                if err.is_timeout() {
                    AppError::ExternalService(format!("欧洲 MeteoAlarm 预警请求超时: {err}"))
                } else {
                    AppError::ExternalService(format!("欧洲 MeteoAlarm 预警请求失败: {err}"))
                }
            })?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::ExternalService(format!(
                "欧洲 MeteoAlarm 预警接口返回异常状态码: HTTP {}",
                status.as_u16()
            )));
        }

        let body = response.text().await.map_err(|err| {
            AppError::ExternalService(format!("读取欧洲 MeteoAlarm 预警响应失败: {err}"))
        })?;

        let fetched_at = Utc::now().to_rfc3339();
        Self::parse_atom_xml(&body, city, fetched_at)
    }
}

fn collect_meteoalarm_tokens(city: &City) -> Vec<String> {
    let mut tokens = Vec::new();
    for field in [
        Some(city.name.as_str()),
        city.local_name.as_deref(),
        Some(city.admin1.as_str()),
    ]
    .into_iter()
    .flatten()
    {
        let folded = fold_latin_lowercase(field);
        if folded.chars().count() >= 2 {
            tokens.push(folded.clone());
        }
        // Also support phrases like "State of Berlin" or "Île-de-France" / "Land Berlin"
        for prefix in ["state of ", "land ", "region ", "city of ", "greater "] {
            if let Some(stripped) = folded.strip_prefix(prefix) {
                let trimmed = stripped.trim();
                if trimmed.chars().count() >= 2 {
                    tokens.push(trimmed.to_string());
                }
            }
        }
    }
    dedup_strings(tokens)
}

fn infer_meteoalarm_severity_from_title(title: &str) -> String {
    let lower = title.to_ascii_lowercase();
    if lower.contains("red ") {
        "Extreme".to_string()
    } else if lower.contains("orange ") || lower.contains("amber ") {
        "Severe".to_string()
    } else if lower.contains("yellow ") {
        "Moderate".to_string()
    } else {
        "Unknown".to_string()
    }
}

fn split_xml_entries(xml: &str) -> Vec<&str> {
    let mut entries = Vec::new();
    let mut rest = xml;
    while let Some(start) = find_xml_open_tag(rest, "entry") {
        let after_start = &rest[start..];
        let Some(end) = after_start.find("</entry>") else {
            break;
        };
        let end_inclusive = end + "</entry>".len();
        entries.push(&after_start[..end_inclusive]);
        rest = &after_start[end_inclusive..];
    }
    entries
}

fn find_xml_open_tag(haystack: &str, tag: &str) -> Option<usize> {
    let pattern = format!("<{tag}");
    let mut offset = 0;
    while let Some(rel) = haystack[offset..].find(&pattern) {
        let pos = offset + rel;
        let after_pos = pos + pattern.len();
        match haystack.as_bytes().get(after_pos).copied() {
            Some(b'>' | b' ' | b'\t' | b'\r' | b'\n' | b'/') => return Some(pos),
            _ => offset = after_pos,
        }
    }
    None
}

fn extract_xml_tag(block: &str, tag: &str) -> Option<String> {
    let start = find_xml_open_tag(block, tag)?;
    let from_tag = &block[start..];
    let gt_rel = from_tag.find('>')?;
    // Self-closing tag (e.g. `<cap:effective/>`) has no text content
    if from_tag[..gt_rel].trim_end().ends_with('/') {
        return None;
    }
    let content_start = start + gt_rel + 1;
    let closing = format!("</{tag}>");
    let end_rel = block[content_start..].find(&closing)?;
    let raw_inner = block[content_start..content_start + end_rel].trim();
    let unwrapped = unwrap_cdata(raw_inner);
    let decoded = unescape_xml_entities(unwrapped).trim().to_string();
    if decoded.is_empty() {
        None
    } else {
        Some(decoded)
    }
}

fn extract_xml_link_href(block: &str) -> Option<String> {
    let mut offset = 0;
    let mut fallback_href: Option<String> = None;

    while let Some(rel) = find_xml_open_tag(&block[offset..], "link") {
        let pos = offset + rel;
        let rest = &block[pos..];
        let Some(gt_rel) = rest.find('>') else {
            break;
        };
        let tag_slice = &rest[..=gt_rel];
        if let Some(raw_href) = extract_xml_attr(tag_slice, "href") {
            let decoded = unescape_xml_entities(&raw_href).trim().to_string();
            if is_http_url(&decoded) {
                let is_cap_xml = tag_slice
                    .to_ascii_lowercase()
                    .contains("application/cap+xml");
                if !is_cap_xml {
                    return Some(decoded);
                }
                if fallback_href.is_none() {
                    fallback_href = Some(decoded);
                }
            }
        }
        offset = pos + gt_rel + 1;
    }

    fallback_href
}

fn extract_xml_attr(tag_slice: &str, attr_name: &str) -> Option<String> {
    let needle = format!("{attr_name}=");
    let mut offset = 0;
    while let Some(rel) = tag_slice[offset..].find(&needle) {
        let pos = offset + rel;
        let prev_ok = pos == 0
            || matches!(
                tag_slice.as_bytes()[pos - 1],
                b' ' | b'\t' | b'\r' | b'\n'
            );
        if !prev_ok {
            offset = pos + needle.len();
            continue;
        }
        let after = &tag_slice[pos + needle.len()..];
        let quote = after.as_bytes().first().copied()?;
        if quote != b'"' && quote != b'\'' {
            return None;
        }
        let value_rest = &after[1..];
        let end_quote = value_rest.find(quote as char)?;
        return Some(value_rest[..end_quote].to_string());
    }
    None
}

fn unwrap_cdata(raw: &str) -> &str {
    if let Some(rest) = raw.strip_prefix("<![CDATA[") {
        if let Some(inner) = rest.strip_suffix("]]>") {
            return inner;
        }
    }
    raw
}

fn unescape_xml_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
}

// ============================================================================
// Alert Provider Registry & Shared Helpers
// ============================================================================

pub struct AlertProviderRegistry {
    providers: Vec<Box<dyn WeatherAlertProvider>>,
}

impl Default for AlertProviderRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl AlertProviderRegistry {
    pub fn new() -> Self {
        Self {
            providers: vec![
                Box::new(NwsAlertProvider::new()),
                Box::new(CmaAlertProvider::new()),
                Box::new(JmaAlertProvider::new()),
                Box::new(MeteoAlarmProvider::new()),
            ],
        }
    }

    pub fn empty() -> Self {
        Self {
            providers: Vec::new(),
        }
    }

    /// Registers an additional regional `WeatherAlertProvider` (e.g. BoM, MSC, KMA).
    pub fn register(&mut self, provider: Box<dyn WeatherAlertProvider>) {
        self.providers.push(provider);
    }

    pub fn registered_provider_ids(&self) -> Vec<&'static str> {
        self.providers.iter().map(|p| p.provider_id()).collect()
    }

    pub fn find_provider(
        &self,
        lat: f64,
        lon: f64,
        country_code: &str,
    ) -> Option<&dyn WeatherAlertProvider> {
        self.providers
            .iter()
            .find(|provider| provider.supports_location(lat, lon, country_code))
            .map(|provider| provider.as_ref())
    }

    pub async fn fetch_for_city(&self, city: &City) -> AppResult<AlertFetchOutcome> {
        let Some(provider) =
            self.find_provider(city.latitude, city.longitude, &city.country_code)
        else {
            return Ok(AlertFetchOutcome {
                supported: false,
                provider_id: UNSUPPORTED_PROVIDER_ID.into(),
                provider_name: UNSUPPORTED_PROVIDER_NAME.into(),
                coverage_notice: UNSUPPORTED_REGION_NOTICE.into(),
                alerts: vec![],
            });
        };

        let alerts = provider.fetch_alerts_for_city(city).await?;

        let provider_name = provider.provider_display_name().to_string();
        let coverage_notice = format!(
            "已接入官方气象预警数据源：{}（仅展示官方实时生效预警，空列表表示当前无生效预警）。",
            provider_name
        );

        Ok(AlertFetchOutcome {
            supported: true,
            provider_id: provider.provider_id().to_string(),
            provider_name,
            coverage_notice,
            alerts,
        })
    }
}

pub fn severity_rank(severity: &str) -> u8 {
    match severity.trim().to_ascii_lowercase().as_str() {
        "extreme" => 4,
        "severe" => 3,
        "moderate" => 2,
        "minor" => 1,
        _ => 0,
    }
}

pub fn meets_min_severity(alert_severity: &str, min_severity: &str) -> bool {
    severity_rank(alert_severity) >= severity_rank(min_severity)
}

pub fn normalize_severity(severity: Option<&str>) -> String {
    match severity
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("extreme") => "Extreme".to_string(),
        Some("severe") => "Severe".to_string(),
        Some("moderate") => "Moderate".to_string(),
        Some("minor") => "Minor".to_string(),
        _ => "Unknown".to_string(),
    }
}

fn sort_alerts_standard(alerts: &mut [WeatherAlert]) {
    alerts.sort_by(|a, b| {
        severity_rank(&b.severity)
            .cmp(&severity_rank(&a.severity))
            .then_with(|| b.effective_at.cmp(&a.effective_at))
            .then_with(|| a.event.cmp(&b.event))
    });
}

fn dedup_alerts_by_uid(alerts: Vec<WeatherAlert>) -> Vec<WeatherAlert> {
    let mut seen = HashSet::new();
    alerts
        .into_iter()
        .filter(|alert| seen.insert(alert.alert_uid.clone()))
        .collect()
}

fn dedup_strings(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter(|item| seen.insert(item.clone()))
        .collect()
}

fn validate_coords(lat: f64, lon: f64) -> AppResult<()> {
    if !lat.is_finite()
        || !lon.is_finite()
        || !(-90.0..=90.0).contains(&lat)
        || !(-180.0..=180.0).contains(&lon)
    {
        return Err(AppError::Validation(format!(
            "无效的地理坐标: lat={lat}, lon={lon}"
        )));
    }
    Ok(())
}

fn approx_deg_dist_sq(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let dlat = lat1 - lat2;
    let avg_lat_rad = ((lat1 + lat2) * 0.5).to_radians();
    let dlon = (lon1 - lon2) * avg_lat_rad.cos();
    dlat * dlat + dlon * dlon
}

fn is_iso2_alpha(code: &str) -> bool {
    code.len() == 2 && code.chars().all(|c| c.is_ascii_alphabetic())
}

fn is_cjk_char(ch: char) -> bool {
    ('\u{4E00}'..='\u{9FFF}').contains(&ch)
}

fn fold_latin_lowercase(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.trim().chars().flat_map(char::to_lowercase) {
        match ch {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => out.push('a'),
            'ç' => out.push('c'),
            'è' | 'é' | 'ê' | 'ë' => out.push('e'),
            'ì' | 'í' | 'î' | 'ï' => out.push('i'),
            'ñ' => out.push('n'),
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' => out.push('o'),
            'ù' | 'ú' | 'û' | 'ü' => out.push('u'),
            'ý' | 'ÿ' => out.push('y'),
            'ß' => out.push_str("ss"),
            other => out.push(other),
        }
    }
    out
}

fn clean_non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn is_http_url(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const SAMPLE_NWS_GEOJSON: &str = r#"{
        "type": "FeatureCollection",
        "features": [
            {
                "id": "https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.minor1",
                "type": "Feature",
                "properties": {
                    "@id": "https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.minor1",
                    "id": "urn:oid:2.49.0.1.840.0.minor1",
                    "areaDesc": "Manhattan",
                    "effective": "2026-07-01T10:00:00-04:00",
                    "onset": "2026-07-01T11:00:00-04:00",
                    "expires": "2026-07-01T18:00:00-04:00",
                    "ends": "2026-07-01T19:00:00-04:00",
                    "severity": "Minor",
                    "urgency": "Expected",
                    "certainty": "Likely",
                    "event": "Wind Advisory",
                    "headline": "Wind Advisory issued for Manhattan",
                    "description": "Southwest winds 20 to 30 mph with gusts up to 45 mph expected.",
                    "instruction": "Secure outdoor objects."
                }
            },
            {
                "id": "https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.severe2",
                "type": "Feature",
                "properties": {
                    "@id": "https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.severe2",
                    "id": "urn:oid:2.49.0.1.840.0.severe2",
                    "areaDesc": "New York County; Kings County",
                    "effective": "2026-07-01T14:00:00-04:00",
                    "onset": "2026-07-01T14:15:00-04:00",
                    "expires": "2026-07-01T20:00:00-04:00",
                    "ends": "2026-07-01T21:00:00-04:00",
                    "severity": "Severe",
                    "urgency": "Immediate",
                    "certainty": "Observed",
                    "event": "Severe Thunderstorm Warning",
                    "headline": "Severe Thunderstorm Warning issued July 1",
                    "description": "60 mph wind gusts and quarter size hail.",
                    "instruction": "Move to an interior room on the lowest floor."
                }
            }
        ]
    }"#;

    const SAMPLE_CMA_JSON: &str = r#"{
        "msg": "success",
        "code": 0,
        "data": {
            "provinceAlarms": [
                {
                    "alertid": "37000041600000_20261229163651",
                    "issuetime": "2026/12/29 16:30",
                    "url": "/publish/alarm/37000041600000_20261229163651.html",
                    "title": "山东省气象台发布海上大风黄色预警"
                },
                {
                    "alertid": "37000041600000_20261229162956",
                    "issuetime": "2026/12/29 16:26",
                    "url": "/publish/alarm/37000041600000_20261229162956.html",
                    "title": "山东省气象台发布寒潮蓝色预警"
                }
            ],
            "page": {
                "pageNo": 1,
                "pageSize": 100,
                "list": [
                    {
                        "alertid": "37000041600000_20261229163651",
                        "issuetime": "2026/12/29 16:30",
                        "url": "/publish/alarm/37000041600000_20261229163651.html",
                        "title": "山东省气象台发布海上大风黄色预警"
                    },
                    {
                        "alertid": "37020041600000_20261229170000",
                        "issuetime": "2026/12/29 17:00",
                        "url": "https://www.nmc.cn/publish/alarm/37020041600000_20261229170000.html",
                        "title": "山东省青岛市气象台发布暴雪红色预警信号"
                    },
                    {
                        "alertid": "53032541600000_20261229224155",
                        "issuetime": "2026/12/29 22:39",
                        "url": "/publish/alarm/53032541600000_20261229224155.html",
                        "title": "云南省曲靖市富源县气象台发布大雾橙色预警信号"
                    }
                ]
            }
        }
    }"#;

    const SAMPLE_JMA_JSON: &str = r#"{
        "reportDatetime": "2026-05-28T10:16:00+09:00",
        "publishingOffice": "気象庁",
        "headlineText": "伊豆諸島南部では、強風や高波に注意してください。",
        "areaTypes": [
            {
                "areas": [
                    {
                        "code": "130010",
                        "warnings": [
                            { "status": "発表警報・注意報はなし" }
                        ]
                    },
                    {
                        "code": "130020",
                        "warnings": [
                            { "code": "14", "status": "継続" },
                            { "code": "03", "status": "発表" }
                        ]
                    },
                    {
                        "code": "130030",
                        "warnings": [
                            { "code": "14", "status": "発表" },
                            { "code": "33", "status": "発表" },
                            { "code": "20", "status": "解除" }
                        ]
                    }
                ]
            }
        ]
    }"#;

    const SAMPLE_METEOALARM_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2">
  <title>MeteoAlarm - Alerting Europe for Extreme Weather</title>
  <entry>
    <link title="Berlin" href="https://meteoalarm.org?geocode=EMMA_ID:DE001" hreflang="en"/>
    <link type="application/cap+xml" href="https://feeds.meteoalarm.org/api/v1/warnings/feeds-germany/cap-1"/>
    <cap:areaDesc>Land Berlin &amp; Umgebung</cap:areaDesc>
    <cap:event>Severe Thunderstorm</cap:event>
    <cap:sent>2026-12-29T13:00:00+00:00</cap:sent>
    <cap:effective>2026-12-29T13:05:00+00:00</cap:effective>
    <cap:onset>2026-12-29T13:15:00+00:00</cap:onset>
    <cap:expires>2026-12-29T18:00:00+00:00</cap:expires>
    <cap:certainty>Likely</cap:certainty>
    <cap:severity>Severe</cap:severity>
    <cap:urgency>Immediate</cap:urgency>
    <cap:status>Actual</cap:status>
    <cap:message_type>Alert</cap:message_type>
    <cap:identifier>2.49.0.0.276.0.DWD.berlin.1</cap:identifier>
    <title>Orange Thunderstorm Warning issued for Germany - Land Berlin</title>
  </entry>
  <entry>
    <link title="Berlin Duplicate" href="https://meteoalarm.org?geocode=EMMA_ID:DE001" hreflang="en"/>
    <cap:areaDesc>Land Berlin - Mitte</cap:areaDesc>
    <cap:event>Severe Thunderstorm</cap:event>
    <cap:sent>2026-12-29T13:00:00+00:00</cap:sent>
    <cap:severity>Severe</cap:severity>
    <cap:urgency>Immediate</cap:urgency>
    <cap:certainty>Likely</cap:certainty>
    <cap:status>Actual</cap:status>
    <cap:identifier>2.49.0.0.276.0.DWD.berlin.1</cap:identifier>
    <title>Orange Thunderstorm Warning issued for Germany - Land Berlin - Mitte</title>
  </entry>
  <entry>
    <link title="Bayern" href="https://meteoalarm.org?geocode=EMMA_ID:DE009" hreflang="en"/>
    <cap:areaDesc>Kreis München</cap:areaDesc>
    <cap:event>Extreme Frost</cap:event>
    <cap:sent>2026-12-29T12:00:00+00:00</cap:sent>
    <cap:expires>2026-12-30T08:00:00+00:00</cap:expires>
    <cap:severity>Extreme</cap:severity>
    <cap:urgency>Immediate</cap:urgency>
    <cap:certainty>Observed</cap:certainty>
    <cap:status>Actual</cap:status>
    <cap:identifier>2.49.0.0.276.0.DWD.munich.2</cap:identifier>
    <title>Red Extreme Low Temperature Warning issued for Germany - Kreis München</title>
  </entry>
</feed>"#;

    fn make_test_city(id: i64, name: &str, country_code: &str, lat: f64, lon: f64) -> City {
        make_full_test_city(id, name, None, "", country_code, lat, lon)
    }

    fn make_full_test_city(
        id: i64,
        name: &str,
        local_name: Option<&str>,
        admin1: &str,
        country_code: &str,
        lat: f64,
        lon: f64,
    ) -> City {
        City {
            id,
            name: name.to_string(),
            local_name: local_name.map(ToString::to_string),
            country: String::new(),
            country_code: country_code.to_string(),
            admin1: admin1.to_string(),
            latitude: lat,
            longitude: lon,
            timezone: "UTC".to_string(),
            is_default: false,
            sort_order: 0,
            is_auto_located: false,
            created_at: "2026-07-01T00:00:00Z".to_string(),
            updated_at: "2026-07-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn parses_nws_geojson_features_and_sorts_by_severity() {
        let fetched_at = "2026-07-01T14:05:00Z".to_string();
        let alerts = NwsAlertProvider::parse_geojson(SAMPLE_NWS_GEOJSON, 42, fetched_at.clone())
            .expect("valid NWS GeoJSON should parse");

        assert_eq!(alerts.len(), 2);

        // Severe alert must be sorted before Minor alert
        let first = &alerts[0];
        assert_eq!(first.id, 0);
        assert_eq!(first.city_id, 42);
        assert_eq!(first.provider, "nws");
        assert_eq!(first.alert_uid, "urn:oid:2.49.0.1.840.0.severe2");
        assert_eq!(first.severity, "Severe");
        assert_eq!(first.urgency, "Immediate");
        assert_eq!(first.certainty, "Observed");
        assert_eq!(first.event, "Severe Thunderstorm Warning");
        assert_eq!(first.headline, "Severe Thunderstorm Warning issued July 1");
        assert_eq!(first.description, "60 mph wind gusts and quarter size hail.");
        assert_eq!(
            first.instruction.as_deref(),
            Some("Move to an interior room on the lowest floor.")
        );
        assert_eq!(first.area_desc, "New York County; Kings County");
        assert_eq!(
            first.effective_at.as_deref(),
            Some("2026-07-01T14:00:00-04:00")
        );
        assert_eq!(first.onset_at.as_deref(), Some("2026-07-01T14:15:00-04:00"));
        assert_eq!(
            first.expires_at.as_deref(),
            Some("2026-07-01T20:00:00-04:00")
        );
        assert_eq!(first.ends_at.as_deref(), Some("2026-07-01T21:00:00-04:00"));
        assert_eq!(
            first.source_url.as_deref(),
            Some("https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.severe2")
        );
        assert_eq!(first.status, "active");
        assert_eq!(first.notified_at, None);
        assert_eq!(first.fetched_at, fetched_at);

        let second = &alerts[1];
        assert_eq!(second.severity, "Minor");
        assert_eq!(second.alert_uid, "urn:oid:2.49.0.1.840.0.minor1");
    }

    #[test]
    fn parses_nws_empty_features_as_empty_vec() {
        let empty_geojson = r#"{
            "type": "FeatureCollection",
            "features": [],
            "title": "Current watches, warnings, and advisories"
        }"#;
        let alerts = NwsAlertProvider::parse_geojson(
            empty_geojson,
            7,
            "2026-07-01T14:05:00Z".to_string(),
        )
        .expect("empty features must succeed");
        assert!(alerts.is_empty());
    }

    #[test]
    fn parses_nws_missing_optional_fields_and_fallback_link() {
        let minimal_geojson = r#"{
            "type": "FeatureCollection",
            "features": [
                {
                    "id": "urn:oid:fallback-id",
                    "type": "Feature",
                    "properties": {
                        "severity": "moderate",
                        "event": "Coastal Flood Statement",
                        "headline": null,
                        "description": "Minor coastal flooding possible.",
                        "instruction": "   ",
                        "areaDesc": "Coastal Queens"
                    }
                }
            ]
        }"#;

        let alerts = NwsAlertProvider::parse_geojson(
            minimal_geojson,
            9,
            "2026-07-01T14:05:00Z".to_string(),
        )
        .expect("minimal NWS feature should parse");
        assert_eq!(alerts.len(), 1);
        let alert = &alerts[0];
        assert_eq!(alert.alert_uid, "urn:oid:fallback-id");
        assert_eq!(alert.severity, "Moderate");
        assert_eq!(alert.urgency, "Unknown");
        assert_eq!(alert.certainty, "Unknown");
        assert_eq!(alert.headline, "Coastal Flood Statement");
        assert_eq!(alert.instruction, None);
        assert_eq!(alert.source_url.as_deref(), Some(NWS_FALLBACK_SOURCE_URL));
    }

    #[test]
    fn rejects_malformed_nws_geojson() {
        let err = NwsAlertProvider::parse_geojson(
            "not valid json",
            1,
            "2026-07-01T14:05:00Z".to_string(),
        )
        .expect_err("malformed JSON must return error");
        assert!(matches!(err, AppError::ExternalService(_)));
    }

    #[test]
    fn detects_us_and_non_us_regions_accurately() {
        let nws = NwsAlertProvider::new();

        // Explicit US and territory country codes (case-insensitive)
        assert!(nws.supports_location(40.7128, -74.0060, "US"));
        assert!(nws.supports_location(40.7128, -74.0060, "us"));
        assert!(nws.supports_location(18.4655, -66.1057, "PR"));
        assert!(nws.supports_location(13.4443, 144.7937, "gu"));
        assert!(nws.supports_location(18.3358, -64.8963, "VI"));
        assert!(nws.supports_location(-14.2710, -170.1322, "AS"));
        assert!(nws.supports_location(15.1850, 145.7467, "MP"));

        // Bounding box fallback when country_code is omitted
        assert!(nws.supports_location(37.7749, -122.4194, "")); // CONUS (San Francisco)
        assert!(nws.supports_location(61.2181, -149.9003, "")); // Alaska (Anchorage)
        assert!(nws.supports_location(21.3069, -157.8583, "")); // Hawaii (Honolulu)
        assert!(nws.supports_location(18.2208, -66.5901, "")); // Puerto Rico

        // Non-US regions must not be supported by NWS
        assert!(!nws.supports_location(39.9042, 116.4074, "CN")); // Beijing
        assert!(!nws.supports_location(35.6762, 139.6503, "JP")); // Tokyo
        assert!(!nws.supports_location(51.5074, -0.1278, "GB")); // London
        assert!(!nws.supports_location(48.8566, 2.3522, "FR")); // Paris
        assert!(!nws.supports_location(-33.8688, 151.2093, "AU")); // Sydney
        assert!(!nws.supports_location(43.6532, -79.3832, "CA")); // Toronto border case
        assert!(!nws.supports_location(25.6866, -100.3161, "MX")); // Monterrey border case
        assert!(!nws.supports_location(39.9042, 116.4074, "")); // Non-US without country_code
    }

    #[test]
    fn cma_provider_supports_china_and_maps_all_34_divisions() {
        let cma = CmaAlertProvider::new();
        assert!(cma.supports_location(39.9042, 116.4074, "CN"));
        assert!(cma.supports_location(31.2304, 121.4737, "cn"));
        assert!(cma.supports_location(39.9042, 116.4074, "")); // Mainland China bbox
        assert!(!cma.supports_location(35.6762, 139.6503, "JP"));
        assert!(!cma.supports_location(37.5665, 126.9780, "KR")); // Explicit non-CN ISO code
        assert!(!cma.supports_location(40.7128, -74.0060, "US"));
        assert!(!cma.supports_location(-23.5505, -46.6333, "BR"));

        assert_eq!(CN_PROVINCE_DIVISIONS.len(), 34);
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Beijing"), Some("北京"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Shandong Province"), Some("山东"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Inner Mongolia"), Some("内蒙古"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Tibet"), Some("西藏"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Xizang"), Some("西藏"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Shaanxi"), Some("陕西"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Shanxi"), Some("山西"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Hong Kong"), Some("香港"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Macau"), Some("澳门"));
        assert_eq!(CmaAlertProvider::map_english_region_to_zh("Taiwan"), Some("台湾"));

        assert_eq!(CmaAlertProvider::map_title_color_to_severity("暴雪红色预警"), "Extreme");
        assert_eq!(CmaAlertProvider::map_title_color_to_severity("大雾橙色预警"), "Severe");
        assert_eq!(CmaAlertProvider::map_title_color_to_severity("大风黄色预警"), "Moderate");
        assert_eq!(CmaAlertProvider::map_title_color_to_severity("寒潮蓝色预警"), "Minor");
        assert_eq!(CmaAlertProvider::map_title_color_to_severity("气象灾害预警"), "Moderate");
    }

    #[test]
    fn cma_provider_parses_matches_dedups_and_returns_empty_for_unaffected_city() {
        let fetched_at = "2026-12-29T14:50:00Z".to_string();

        // Qingdao, Shandong -> matches 3 unique Shandong/Qingdao alerts (deduping duplicate alertid)
        let qingdao = make_full_test_city(
            11,
            "Qingdao",
            Some("青岛"),
            "Shandong",
            "CN",
            36.0671,
            120.3826,
        );
        let qd_alerts = CmaAlertProvider::parse_nmc_json(SAMPLE_CMA_JSON, &qingdao, fetched_at.clone())
            .expect("valid CMA JSON should parse");
        assert_eq!(qd_alerts.len(), 3);
        assert_eq!(qd_alerts[0].severity, "Extreme"); // 暴雪红色预警信号
        assert_eq!(qd_alerts[0].alert_uid, "cma:37020041600000_20261229170000");
        assert_eq!(
            qd_alerts[0].source_url.as_deref(),
            Some("https://www.nmc.cn/publish/alarm/37020041600000_20261229170000.html")
        );
        assert_eq!(qd_alerts[0].effective_at.as_deref(), Some("2026-12-29T17:00:00+08:00"));
        assert_eq!(qd_alerts[1].severity, "Moderate"); // 海上大风黄色预警 (deduplicated!)
        assert_eq!(
            qd_alerts[1].source_url.as_deref(),
            Some("https://www.nmc.cn/publish/alarm/37000041600000_20261229163651.html")
        );
        assert_eq!(qd_alerts[2].severity, "Minor"); // 寒潮蓝色预警

        // Kunming, Yunnan (English-only city without local_name) -> matches Yunnan orange alert
        let kunming = make_full_test_city(12, "Kunming", None, "Yunnan", "CN", 25.0389, 102.7183);
        let km_alerts = CmaAlertProvider::parse_nmc_json(SAMPLE_CMA_JSON, &kunming, fetched_at.clone())
            .expect("Yunnan alerts should parse");
        assert_eq!(km_alerts.len(), 1);
        assert_eq!(km_alerts[0].severity, "Severe");
        assert_eq!(km_alerts[0].provider, "cma");

        // Beijing -> 0 matching alerts in fixture -> cleanly returns empty Vec
        let beijing = make_full_test_city(13, "Beijing", Some("北京"), "Beijing", "CN", 39.9042, 116.4074);
        let bj_alerts = CmaAlertProvider::parse_nmc_json(SAMPLE_CMA_JSON, &beijing, fetched_at)
            .expect("unaffected city should succeed with empty vec");
        assert!(bj_alerts.is_empty());
    }

    #[test]
    fn jma_provider_resolves_offices_and_filters_active_warnings_only() {
        let jma = JmaAlertProvider::new();
        assert!(jma.supports_location(35.6762, 139.6503, "JP"));
        assert!(jma.supports_location(34.6937, 135.5023, "jp"));
        assert!(jma.supports_location(35.6762, 139.6503, ""));
        assert!(!jma.supports_location(39.9042, 116.4074, "CN"));
        assert!(!jma.supports_location(37.5665, 126.9780, "KR"));
        assert!(!jma.supports_location(40.7128, -74.0060, "US"));

        assert_eq!(JmaAlertProvider::resolve_office(35.6762, 139.6503).code, "130000"); // Tokyo
        assert_eq!(JmaAlertProvider::resolve_office(34.6937, 135.5023).code, "270000"); // Osaka
        assert_eq!(JmaAlertProvider::resolve_office(35.0116, 135.7681).code, "260000"); // Kyoto
        assert_eq!(JmaAlertProvider::resolve_office(43.0618, 141.3545).code, "016000"); // Sapporo
        assert_eq!(JmaAlertProvider::resolve_office(33.5902, 130.4017).code, "400000"); // Fukuoka
        assert_eq!(JmaAlertProvider::resolve_office(26.2124, 127.6809).code, "471000"); // Okinawa
        assert_eq!(JmaAlertProvider::resolve_office(35.1815, 136.9066).code, "230000"); // Aichi
        assert_eq!(JmaAlertProvider::resolve_office(38.2682, 140.8694).code, "040000"); // Miyagi
        assert_eq!(JmaAlertProvider::resolve_office(34.3853, 132.4553).code, "340000"); // Hiroshima
        assert_eq!(JmaAlertProvider::resolve_office(31.5966, 130.5571).code, "460100"); // Kagoshima

        let tokyo_office = JmaAlertProvider::resolve_office(35.6762, 139.6503);
        let alerts = JmaAlertProvider::parse_warning_json(
            SAMPLE_JMA_JSON,
            21,
            tokyo_office,
            "2026-05-28T01:20:00Z".to_string(),
        )
        .expect("valid JMA JSON should parse");

        // Code 20 ("解除") and "発表警報・注意報はなし" must be excluded;
        // Code 14 appears twice and must be deduplicated -> 3 active warnings: 33, 03, 14
        assert_eq!(alerts.len(), 3);
        assert_eq!(alerts[0].alert_uid, "jma:130000:33");
        assert_eq!(alerts[0].severity, "Extreme");
        assert!(alerts[0].event.contains("大雨特别警报"));
        assert_eq!(
            alerts[0].source_url.as_deref(),
            Some("https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=130000")
        );

        assert_eq!(alerts[1].alert_uid, "jma:130000:03");
        assert_eq!(alerts[1].severity, "Severe");
        assert!(alerts[1].event.contains("大雨警报"));

        assert_eq!(alerts[2].alert_uid, "jma:130000:14");
        assert_eq!(alerts[2].severity, "Moderate");
        assert!(alerts[2].event.contains("雷电注意报"));
        assert_eq!(alerts[2].provider, "jma");
    }

    #[test]
    fn meteoalarm_provider_maps_european_countries_and_parses_atom_cap_xml() {
        let meteo = MeteoAlarmProvider::new();
        for code in [
            "DE", "FR", "IT", "ES", "GB", "UK", "NL", "BE", "AT", "CH", "PL", "SE", "NO", "FI",
            "DK", "CZ", "PT", "GR", "IE", "HU", "RO", "BG", "HR", "SI", "SK", "RS", "LU", "EE",
            "LV", "LT", "IS", "CY", "MT", "BA", "ME", "MK", "MD", "IL",
        ] {
            assert!(
                meteo.supports_location(50.0, 10.0, code),
                "MeteoAlarm must support {code}"
            );
        }
        assert_eq!(MeteoAlarmProvider::country_code_to_slug("CZ"), Some("czechia"));
        assert_eq!(MeteoAlarmProvider::country_code_to_slug("GB"), Some("united-kingdom"));
        assert_eq!(MeteoAlarmProvider::country_code_to_slug("UK"), Some("united-kingdom"));
        assert_eq!(
            MeteoAlarmProvider::country_code_to_slug("MK"),
            Some("republic-of-north-macedonia")
        );
        assert!(!meteo.supports_location(40.7128, -74.0060, "US"));
        assert!(!meteo.supports_location(39.9042, 116.4074, "CN"));
        assert!(!meteo.supports_location(35.6762, 139.6503, "JP"));
        assert!(!meteo.supports_location(-23.5505, -46.6333, "BR"));

        // Exact sub-region match for Berlin (deduplicates shared cap:identifier!)
        let berlin = make_full_test_city(31, "Berlin", Some("柏林"), "State of Berlin", "DE", 52.52, 13.405);
        let berlin_alerts = MeteoAlarmProvider::parse_atom_xml(
            SAMPLE_METEOALARM_XML,
            &berlin,
            "2026-12-29T14:55:00Z".to_string(),
        )
        .expect("Berlin MeteoAlarm XML should parse");
        assert_eq!(berlin_alerts.len(), 1);
        assert_eq!(berlin_alerts[0].alert_uid, "meteoalarm:2.49.0.0.276.0.DWD.berlin.1");
        assert_eq!(berlin_alerts[0].severity, "Severe");
        assert_eq!(berlin_alerts[0].event, "Severe Thunderstorm");
        assert_eq!(berlin_alerts[0].area_desc, "Land Berlin & Umgebung");
        assert_eq!(
            berlin_alerts[0].source_url.as_deref(),
            Some("https://meteoalarm.org?geocode=EMMA_ID:DE001")
        );
        assert_eq!(berlin_alerts[0].provider, "meteoalarm");

        // Unmatched city in Germany -> falls back to top national alerts sorted by severity
        let hamburg = make_full_test_city(32, "Hamburg", None, "Hamburg", "DE", 53.5511, 9.9937);
        let national_alerts = MeteoAlarmProvider::parse_atom_xml(
            SAMPLE_METEOALARM_XML,
            &hamburg,
            "2026-12-29T14:55:00Z".to_string(),
        )
        .expect("national fallback should parse");
        assert_eq!(national_alerts.len(), 2);
        assert_eq!(national_alerts[0].severity, "Extreme"); // Munich Extreme Frost first
        assert_eq!(national_alerts[0].area_desc, "Kreis München");
        assert_eq!(national_alerts[1].severity, "Severe");

        // Empty valid feed -> 0 alerts
        let empty_feed = r#"<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>"#;
        let empty = MeteoAlarmProvider::parse_atom_xml(
            empty_feed,
            &berlin,
            "2026-12-29T14:55:00Z".to_string(),
        )
        .expect("empty Atom feed must succeed");
        assert!(empty.is_empty());

        // Invalid non-Atom payload -> error
        let err = MeteoAlarmProvider::parse_atom_xml(
            "<html>502 Bad Gateway</html>",
            &berlin,
            "2026-12-29T14:55:00Z".to_string(),
        )
        .expect_err("non-Atom HTML must error");
        assert!(matches!(err, AppError::ExternalService(_)));
    }

    #[tokio::test]
    async fn registry_routes_all_four_providers_and_returns_honest_unsupported_outcome() {
        let registry = AlertProviderRegistry::new();
        assert_eq!(
            registry.registered_provider_ids(),
            vec!["nws", "cma", "jma", "meteoalarm"]
        );

        assert_eq!(
            registry
                .find_provider(40.7128, -74.0060, "US")
                .map(|p| p.provider_id()),
            Some("nws")
        );
        assert_eq!(
            registry
                .find_provider(39.9042, 116.4074, "CN")
                .map(|p| p.provider_id()),
            Some("cma")
        );
        assert_eq!(
            registry
                .find_provider(35.6762, 139.6503, "JP")
                .map(|p| p.provider_id()),
            Some("jma")
        );
        assert_eq!(
            registry
                .find_provider(52.5200, 13.4050, "DE")
                .map(|p| p.provider_id()),
            Some("meteoalarm")
        );
        assert_eq!(
            registry
                .find_provider(48.8566, 2.3522, "FR")
                .map(|p| p.provider_id()),
            Some("meteoalarm")
        );

        let sao_paulo = make_test_city(10, "Sao Paulo", "BR", -23.5505, -46.6333);
        let outcome = registry
            .fetch_for_city(&sao_paulo)
            .await
            .expect("unsupported region must not fail");

        assert!(!outcome.supported);
        assert_eq!(outcome.provider_id, "unsupported");
        assert_eq!(outcome.provider_name, "暂不支持");
        assert_eq!(outcome.coverage_notice, UNSUPPORTED_REGION_NOTICE);
        assert!(outcome.alerts.is_empty());
    }

    struct MockAustralianProvider;

    #[async_trait::async_trait]
    impl WeatherAlertProvider for MockAustralianProvider {
        fn provider_id(&self) -> &'static str {
            "bom_mock"
        }

        fn provider_display_name(&self) -> &'static str {
            "澳大利亚气象局 (BoM 测试源)"
        }

        fn supports_location(&self, _lat: f64, _lon: f64, country_code: &str) -> bool {
            country_code.eq_ignore_ascii_case("AU")
        }

        async fn fetch_alerts(
            &self,
            city_id: i64,
            _lat: f64,
            _lon: f64,
        ) -> AppResult<Vec<WeatherAlert>> {
            Ok(vec![WeatherAlert {
                id: 0,
                alert_uid: "bom:test:1".to_string(),
                city_id,
                provider: self.provider_id().to_string(),
                severity: "Severe".to_string(),
                urgency: "Immediate".to_string(),
                certainty: "Observed".to_string(),
                event: "Severe Weather Warning".to_string(),
                headline: "Severe Weather Warning for Sydney".to_string(),
                description: "Custom provider extensibility verification".to_string(),
                instruction: None,
                area_desc: "Sydney Metropolitan".to_string(),
                effective_at: None,
                onset_at: None,
                expires_at: None,
                ends_at: None,
                source_url: None,
                status: "active".to_string(),
                notified_at: None,
                fetched_at: "2026-07-01T12:00:00Z".to_string(),
            }])
        }
    }

    #[tokio::test]
    async fn registry_allows_registering_new_regional_providers() {
        let mut registry = AlertProviderRegistry::new();
        registry.register(Box::new(MockAustralianProvider));
        assert_eq!(
            registry.registered_provider_ids(),
            vec!["nws", "cma", "jma", "meteoalarm", "bom_mock"]
        );

        let sydney = make_test_city(15, "Sydney", "AU", -33.8688, 151.2093);
        let outcome = registry
            .fetch_for_city(&sydney)
            .await
            .expect("registered provider should handle AU");

        assert!(outcome.supported);
        assert_eq!(outcome.provider_id, "bom_mock");
        assert_eq!(outcome.alerts.len(), 1);
        assert_eq!(outcome.alerts[0].event, "Severe Weather Warning");
    }

    #[tokio::test]
    async fn nws_provider_sends_compliant_headers_and_handles_http_status() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let captured = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap();
            let req_text = String::from_utf8_lossy(&buf[..n]).to_string();

            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/geo+json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                SAMPLE_NWS_GEOJSON.len(),
                SAMPLE_NWS_GEOJSON
            );
            stream.write_all(resp.as_bytes()).await.unwrap();
            let _ = stream.shutdown().await;
            req_text
        });

        let provider = NwsAlertProvider::with_base_url(format!("http://{addr}"));
        let alerts = provider
            .fetch_alerts(99, 40.7128, -74.0060)
            .await
            .expect("mock NWS server should succeed");

        let raw_request = captured.await.unwrap();
        let lower_req = raw_request.to_ascii_lowercase();
        assert!(raw_request.starts_with("GET /alerts/active?point=40.7128,-74.0060 HTTP/1.1"));
        assert!(lower_req.contains("user-agent: (weatherdesktop/1.0.0, https://weather-desktop.local)"));
        assert!(lower_req.contains("accept: application/geo+json"));
        assert_eq!(alerts.len(), 2);
        assert_eq!(alerts[0].severity, "Severe");
        assert_eq!(alerts[0].city_id, 99);
    }

    #[tokio::test]
    async fn cma_jma_and_meteoalarm_providers_fetch_over_http_mock_servers() {
        // 1. Mock CMA server
        let cma_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cma_addr = cma_listener.local_addr().unwrap();
        let cma_req = tokio::spawn(async move {
            let (mut stream, _) = cma_listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                SAMPLE_CMA_JSON.len(),
                SAMPLE_CMA_JSON
            );
            stream.write_all(resp.as_bytes()).await.unwrap();
            let _ = stream.shutdown().await;
            req
        });
        let cma = CmaAlertProvider::with_base_url(format!("http://{cma_addr}"));
        let qingdao = make_full_test_city(51, "Qingdao", Some("青岛"), "Shandong", "CN", 36.07, 120.38);
        let cma_alerts = cma.fetch_alerts_for_city(&qingdao).await.expect("mock CMA");
        assert!(cma_req
            .await
            .unwrap()
            .starts_with("GET /rest/findAlarm?pageNo=1&pageSize=100 HTTP/1.1"));
        assert_eq!(cma_alerts.len(), 3);

        // 2. Mock JMA server
        let jma_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let jma_addr = jma_listener.local_addr().unwrap();
        let jma_req = tokio::spawn(async move {
            let (mut stream, _) = jma_listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                SAMPLE_JMA_JSON.len(),
                SAMPLE_JMA_JSON
            );
            stream.write_all(resp.as_bytes()).await.unwrap();
            let _ = stream.shutdown().await;
            req
        });
        let jma = JmaAlertProvider::with_base_url(format!("http://{jma_addr}"));
        let tokyo = make_full_test_city(52, "Tokyo", Some("东京"), "Tokyo", "JP", 35.6762, 139.6503);
        let jma_alerts = jma.fetch_alerts_for_city(&tokyo).await.expect("mock JMA");
        assert!(jma_req
            .await
            .unwrap()
            .starts_with("GET /bosai/warning/data/warning/130000.json HTTP/1.1"));
        assert_eq!(jma_alerts.len(), 3);

        // 3. Mock MeteoAlarm server
        let meteo_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let meteo_addr = meteo_listener.local_addr().unwrap();
        let meteo_req = tokio::spawn(async move {
            let (mut stream, _) = meteo_listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/atom+xml; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                SAMPLE_METEOALARM_XML.len(),
                SAMPLE_METEOALARM_XML
            );
            stream.write_all(resp.as_bytes()).await.unwrap();
            let _ = stream.shutdown().await;
            req
        });
        let meteo = MeteoAlarmProvider::with_base_url(format!("http://{meteo_addr}"));
        let berlin = make_full_test_city(53, "Berlin", Some("柏林"), "Berlin", "DE", 52.52, 13.405);
        let meteo_alerts = meteo.fetch_alerts_for_city(&berlin).await.expect("mock MeteoAlarm");
        assert!(meteo_req
            .await
            .unwrap()
            .starts_with("GET /feeds/meteoalarm-legacy-atom-germany HTTP/1.1"));
        assert_eq!(meteo_alerts.len(), 1);
    }

    #[test]
    fn severity_rank_and_filtering_behave_correctly() {
        assert_eq!(severity_rank("Extreme"), 4);
        assert_eq!(severity_rank("Severe"), 3);
        assert_eq!(severity_rank("Moderate"), 2);
        assert_eq!(severity_rank("Minor"), 1);
        assert_eq!(severity_rank("Unknown"), 0);
        assert_eq!(severity_rank(""), 0);
        assert_eq!(severity_rank("extreme"), 4);
        assert_eq!(severity_rank("  SEVERE "), 3);

        assert!(meets_min_severity("Extreme", "Extreme"));
        assert!(meets_min_severity("Extreme", "Moderate"));
        assert!(meets_min_severity("Severe", "Moderate"));
        assert!(meets_min_severity("Moderate", "Moderate"));
        assert!(!meets_min_severity("Minor", "Moderate"));
        assert!(!meets_min_severity("Unknown", "Moderate"));
        assert!(!meets_min_severity("Unknown", "Minor"));
        assert!(meets_min_severity("Unknown", "Unknown"));
        assert!(meets_min_severity("minor", "MINOR"));
    }
}
