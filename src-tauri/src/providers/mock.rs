use chrono::{Duration, Utc};

use crate::models::{
    AirQualityData, City, CurrentWeather, DailyForecastPoint, HistoricalWeatherDay,
    HourlyForecastPoint, WeatherBundle,
};

pub const MOCK_DATA_SOURCE: &str = "mock_weather_provider_test_only";
pub const MOCK_WARNING_BANNER: &str =
    "[MOCK 测试数据] 当前数据由隔离的 MockWeatherProvider 生成，仅供自动化测试与离线验证使用，严禁混入真实实况展示。";

/// Isolated deterministic Mock Weather Provider for tests & failure simulation.
/// Every output carries `data_source = MOCK_DATA_SOURCE` and an explicit warning banner.
#[derive(Debug, Clone, Default)]
pub struct MockWeatherProvider;

impl MockWeatherProvider {
    pub fn new() -> Self {
        Self
    }

    pub fn build_mock_bundle(&self, city: City, temp_c: f64, weather_code: i32) -> WeatherBundle {
        let now = Utc::now();
        let today = now.format("%Y-%m-%d").to_string();

        let current = CurrentWeather {
            time: format!("{}T12:00", today),
            temperature_2m: temp_c,
            apparent_temperature: temp_c - 1.5,
            relative_humidity_2m: 58.0,
            precipitation: if weather_code >= 51 { 2.4 } else { 0.0 },
            rain: if (51..=67).contains(&weather_code) || (80..=82).contains(&weather_code) {
                2.4
            } else {
                0.0
            },
            showers: 0.0,
            snowfall: if (71..=77).contains(&weather_code) || (85..=86).contains(&weather_code) {
                1.2
            } else {
                0.0
            },
            weather_code,
            cloud_cover: if weather_code == 0 { 10.0 } else { 72.0 },
            pressure_msl: 1013.2,
            wind_speed_10m: 14.5,
            wind_direction_10m: 225.0,
            wind_gusts_10m: 23.0,
            visibility: Some(15000.0),
            uv_index: Some(4.2),
            is_day: true,
        };

        let hourly: Vec<HourlyForecastPoint> = (0..24)
            .map(|h| HourlyForecastPoint {
                time: format!("{}T{:02}:00", today, h),
                temperature_2m: temp_c + ((h as f64 - 12.0) / 4.0).cos() * 3.0,
                apparent_temperature: Some(temp_c - 1.5),
                precipitation_probability: Some(if weather_code >= 51 { 75.0 } else { 15.0 }),
                precipitation: Some(if weather_code >= 51 { 1.1 } else { 0.0 }),
                weather_code,
                wind_speed_10m: Some(14.5),
                wind_direction_10m: Some(225.0),
                relative_humidity_2m: Some(58.0),
                uv_index: Some(if (8..=16).contains(&h) { 4.0 } else { 0.0 }),
                visibility: Some(15000.0),
                is_day: (7..=18).contains(&h),
            })
            .collect();

        let daily: Vec<DailyForecastPoint> = (0..7)
            .map(|d| {
                let date = (now + Duration::days(d)).format("%Y-%m-%d").to_string();
                DailyForecastPoint {
                    date: date.clone(),
                    weather_code,
                    temperature_2m_max: temp_c + 4.0,
                    temperature_2m_min: temp_c - 4.0,
                    sunrise: Some(format!("{}T06:45", date)),
                    sunset: Some(format!("{}T17:45", date)),
                    uv_index_max: Some(5.0),
                    precipitation_sum: Some(if weather_code >= 51 { 8.5 } else { 0.0 }),
                    precipitation_probability_max: Some(if weather_code >= 51 { 80.0 } else { 20.0 }),
                    wind_speed_10m_max: Some(22.0),
                    wind_direction_10m_dominant: Some(225.0),
                }
            })
            .collect();

        WeatherBundle {
            timezone: city.timezone.clone(),
            utc_offset_seconds: 28800,
            city,
            current,
            hourly,
            daily,
            air_quality: Some(AirQualityData {
                time: format!("{}T12:00", today),
                european_aqi: Some(30.0),
                us_aqi: Some(45.0),
                pm2_5: Some(12.0),
                pm10: Some(22.0),
                carbon_monoxide: Some(280.0),
                nitrogen_dioxide: Some(14.0),
                ozone: Some(55.0),
                uv_index: Some(4.2),
                data_source: MOCK_DATA_SOURCE.to_string(),
            }),
            data_source: MOCK_DATA_SOURCE.to_string(),
            from_cache: false,
            is_stale: false,
            fetched_at: now.to_rfc3339(),
            warning_message: Some(MOCK_WARNING_BANNER.to_string()),
        }
    }

    pub fn build_mock_history(&self, days: usize, base_temp: f64) -> Vec<HistoricalWeatherDay> {
        let now = Utc::now();
        (0..days)
            .rev()
            .map(|offset| {
                let d = (now - Duration::days((offset + 7) as i64))
                    .format("%Y-%m-%d")
                    .to_string();
                HistoricalWeatherDay {
                    date: d.clone(),
                    temp_max: Some(base_temp + 4.5),
                    temp_min: Some(base_temp - 3.5),
                    temp_mean: Some(base_temp + 0.5),
                    precipitation_sum: Some(if offset % 3 == 0 { 4.2 } else { 0.0 }),
                    rain_sum: Some(if offset % 3 == 0 { 4.2 } else { 0.0 }),
                    snowfall_sum: Some(0.0),
                    wind_speed_max: Some(16.0),
                    weather_code: Some(if offset % 3 == 0 { 61 } else { 0 }),
                    sunrise: Some(format!("{}T06:50", d)),
                    sunset: Some(format!("{}T17:40", d)),
                    data_source: MOCK_DATA_SOURCE.to_string(),
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mock_provider_always_marks_data_source_explicitly() {
        let city = City {
            id: 99,
            name: "Mock City".into(),
            local_name: Some("模拟测试城市".into()),
            country: "Test".into(),
            country_code: "TS".into(),
            admin1: "Lab".into(),
            latitude: 39.9,
            longitude: 116.4,
            timezone: "Asia/Shanghai".into(),
            is_default: false,
            sort_order: 0,
            is_auto_located: false,
            created_at: Utc::now().to_rfc3339(),
            updated_at: Utc::now().to_rfc3339(),
        };
        let bundle = MockWeatherProvider::new().build_mock_bundle(city, 20.0, 61);
        assert_eq!(bundle.data_source, MOCK_DATA_SOURCE);
        assert!(bundle.warning_message.unwrap().contains("MOCK"));
        let hist = MockWeatherProvider::new().build_mock_history(5, 18.0);
        assert_eq!(hist.len(), 5);
        assert!(hist.iter().all(|d| d.data_source == MOCK_DATA_SOURCE));
    }
}
