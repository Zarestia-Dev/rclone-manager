use serde_json::Value;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

pub const OPTIONS_CACHE_TTL: Duration = Duration::from_secs(300);

/// Each backend's rclone options with their current values, kept for [`OPTIONS_CACHE_TTL`].
#[derive(Debug, Default)]
pub struct OptionsCache {
    entries: RwLock<HashMap<String, (Instant, Value)>>,
}

impl OptionsCache {
    pub async fn get(&self, backend_name: &str) -> Option<Value> {
        self.entries
            .read()
            .await
            .get(backend_name)
            .filter(|(cached_at, _)| cached_at.elapsed() < OPTIONS_CACHE_TTL)
            .map(|(_, payload)| payload.clone())
    }

    pub async fn set(&self, backend_name: String, payload: Value) {
        self.entries
            .write()
            .await
            .insert(backend_name, (Instant::now(), payload));
    }

    /// Forgets a backend's options: they were changed, or its engine started again.
    pub async fn remove(&self, backend_name: &str) {
        self.entries.write().await.remove(backend_name);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn each_backend_keeps_its_own_options_until_removed() {
        let cache = OptionsCache::default();
        let payload = json!({"main": [{"Name": "Belgeler & Arşiv", "Value": false}]});

        assert!(cache.get("NAS").await.is_none());
        cache.set("NAS".into(), payload.clone()).await;
        cache.set("Local".into(), json!({"main": []})).await;
        assert_eq!(cache.get("NAS").await, Some(payload));

        cache.remove("NAS").await;
        assert!(cache.get("NAS").await.is_none());
        assert_eq!(cache.get("Local").await, Some(json!({"main": []})));
    }

    #[tokio::test]
    async fn expired_options_are_not_returned() {
        let cache = OptionsCache::default();
        cache.entries.write().await.insert(
            "NAS".into(),
            (
                Instant::now() - OPTIONS_CACHE_TTL - Duration::from_secs(1),
                json!({}),
            ),
        );
        assert!(cache.get("NAS").await.is_none());
    }

    #[tokio::test]
    async fn option_loading_keeps_the_captured_backend_during_a_switch() {
        use crate::context::AppHandle;
        use crate::rclone::{
            backend::{BackendManager, routing_transport::RoutingTransport, types::Backend},
            queries::flags::get_all_options_with_values,
        };
        use crate::services::settings::{AppSettingsManager, schema::AppSettings};
        use crate::utils::types::state::RcloneState;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let directory = tempfile::tempdir().unwrap();
        let settings: AppSettingsManager = rcman::SettingsManager::builder("options-test", "1")
            .with_config_dir(directory.path())
            .with_schema::<AppSettings>()
            .with_sub_settings(rcman::SubSettingsConfig::new("remotes").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("backend").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("quick_runs").with_profiles())
            .with_sub_settings(rcman::SubSettingsConfig::singlefile("workflows").with_profiles())
            .build()
            .unwrap();
        let manager = BackendManager::new();
        manager
            .add(
                &settings,
                Backend::new_remote("NAS", "127.0.0.1", listener.local_addr().unwrap().port()),
                crate::rclone::backend::CopySources::default(),
            )
            .await
            .unwrap();
        manager
            .add(
                &settings,
                Backend::new_remote("Other", "127.0.0.1", 0),
                crate::rclone::backend::CopySources::default(),
            )
            .await
            .unwrap();
        manager.switch_to(&settings, "NAS").await.unwrap();
        let app = AppHandle::default();
        app.manage(manager);
        app.manage(RcloneState::new(
            reqwest::Client::builder()
                .timeout(Duration::from_secs(2))
                .build()
                .unwrap(),
            std::sync::Arc::new(RoutingTransport::new(app.clone())),
        ));
        let server = crate::utils::spawn(async move {
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let (header_end, length, path) = loop {
                    assert_ne!(socket.read_buf(&mut request).await.unwrap(), 0);
                    if let Some(index) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&request[..index]);
                        let path = headers.split_whitespace().nth(1).unwrap().to_string();
                        let length = headers
                            .lines()
                            .find_map(|line| {
                                let (name, value) = line.split_once(':')?;
                                name.eq_ignore_ascii_case("content-length")
                                    .then(|| value.trim().parse::<usize>().unwrap())
                            })
                            .unwrap();
                        break (index + 4, length, path);
                    }
                };
                while request.len() < header_end + length {
                    assert_ne!(socket.read_buf(&mut request).await.unwrap(), 0);
                }
                let response = match path.as_str() {
                    "/options/info" => {
                        json!({"main": [{"Name": "transfers", "FieldName": "Transfers"}]})
                    }
                    "/options/get" => json!({"main": {"Transfers": 7}}),
                    _ => panic!("unexpected options request: {path}"),
                }
                .to_string();
                socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).as_bytes()).await.unwrap();
            }
        });

        let manager = app.state::<BackendManager>();
        let cache_guard = manager.options_cache.entries.write().await;
        let mut query = Box::pin(tokio::task::unconstrained(get_all_options_with_values(app)));
        // Poll until the query has captured the backend and waits for the held cache lock.
        assert!(futures::poll!(query.as_mut()).is_pending());
        manager.switch_to(&settings, "Other").await.unwrap();
        drop(cache_guard);

        let result = tokio::time::timeout(Duration::from_secs(3), query).await;
        if !matches!(&result, Ok(Ok(_))) {
            server.abort();
        }
        let response = result
            .unwrap()
            .expect("options must use the backend captured before the switch");
        server.await.unwrap();
        assert_eq!(response["main"][0]["Value"], 7);
        assert_eq!(response["main"][0]["ValueStr"], "7");
        assert_eq!(manager.options_cache.get("NAS").await, Some(response));
        assert_eq!(manager.get_active_name().await, "Other");
        assert!(manager.options_cache.get("Other").await.is_none());
    }
}
