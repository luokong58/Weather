use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::Utc;
use serde_json::Value;
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::database::Database;
use crate::models::WeatherEvent;

pub const EVENT_SCHEMA_VERSION: &str = "2.0";
const DEFAULT_DEDUP_WINDOW_SECS: u64 = 30;
const MAX_IN_MEMORY_EVENTS: usize = 120;

/// Central decoupled Weather Event Bus driving Widget, Alerts, Automation, AI, Calendar, and Ambient.
pub struct WeatherEventBus {
    tx: broadcast::Sender<WeatherEvent>,
    dedup_cache: Mutex<HashMap<String, Instant>>,
    recent: Mutex<VecDeque<WeatherEvent>>,
    db: Option<Arc<Database>>,
    dedup_window: Duration,
}

impl WeatherEventBus {
    pub fn new(db: Option<Arc<Database>>) -> Self {
        let (tx, _) = broadcast::channel(128);
        Self {
            tx,
            dedup_cache: Mutex::new(HashMap::new()),
            recent: Mutex::new(VecDeque::with_capacity(MAX_IN_MEMORY_EVENTS)),
            db,
            dedup_window: Duration::from_secs(DEFAULT_DEDUP_WINDOW_SECS),
        }
    }

    pub fn with_dedup_window(db: Option<Arc<Database>>, dedup_window: Duration) -> Self {
        let mut bus = Self::new(db);
        bus.dedup_window = dedup_window;
        bus
    }

    pub fn subscribe(&self) -> broadcast::Receiver<WeatherEvent> {
        self.tx.subscribe()
    }

    /// Publishes an event with unified schema v2.0. Returns `Some(event)` when accepted or `None` if deduplicated.
    pub fn publish(
        &self,
        event_type: &str,
        city_id: Option<i64>,
        source: &str,
        payload: Value,
        dedup_key: Option<&str>,
    ) -> Option<WeatherEvent> {
        let now = Instant::now();
        if let Some(key) = dedup_key {
            let mut map = self.dedup_cache.lock().unwrap_or_else(|e| e.into_inner());
            map.retain(|_, ts| now.duration_since(*ts) < self.dedup_window);
            if let Some(last) = map.get(key) {
                if now.duration_since(*last) < self.dedup_window {
                    return None;
                }
            }
            map.insert(key.to_string(), now);
        }

        let event = WeatherEvent {
            event_id: Uuid::new_v4().to_string(),
            event_type: event_type.to_string(),
            city_id,
            occurred_at: Utc::now().to_rfc3339(),
            source: source.to_string(),
            payload,
            schema_version: EVENT_SCHEMA_VERSION.to_string(),
        };

        {
            let mut ring = self.recent.lock().unwrap_or_else(|e| e.into_inner());
            if ring.len() >= MAX_IN_MEMORY_EVENTS {
                ring.pop_back();
            }
            ring.push_front(event.clone());
        }

        if let Some(db) = &self.db {
            let _ = db.insert_weather_event_log(&event);
        }

        let _ = self.tx.send(event.clone());
        Some(event)
    }

    pub fn recent_events(&self, limit: usize) -> Vec<WeatherEvent> {
        let clamped = limit.clamp(1, MAX_IN_MEMORY_EVENTS);
        if let Some(db) = &self.db {
            if let Ok(rows) = db.list_recent_weather_events(clamped) {
                if !rows.is_empty() {
                    return rows;
                }
            }
        }
        let ring = self.recent.lock().unwrap_or_else(|e| e.into_inner());
        ring.iter().take(clamped).cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn event_bus_publishes_unified_schema_and_deduplicates() {
        let bus = WeatherEventBus::with_dedup_window(None, Duration::from_secs(60));
        let mut rx = bus.subscribe();

        let first = bus.publish(
            "WeatherUpdated",
            Some(1),
            "open_meteo",
            json!({ "temp": 18.5 }),
            Some("weather:1:18.5"),
        );
        assert!(first.is_some());
        let evt = first.unwrap();
        assert_eq!(evt.schema_version, "2.0");
        assert_eq!(evt.event_type, "WeatherUpdated");
        assert_eq!(evt.city_id, Some(1));
        assert!(!evt.event_id.is_empty());

        let dup = bus.publish(
            "WeatherUpdated",
            Some(1),
            "open_meteo",
            json!({ "temp": 18.5 }),
            Some("weather:1:18.5"),
        );
        assert!(dup.is_none(), "duplicate key within window must be suppressed");

        let received = rx.try_recv().expect("subscriber must receive event");
        assert_eq!(received.event_id, evt.event_id);
        assert_eq!(bus.recent_events(10).len(), 1);
    }
}
