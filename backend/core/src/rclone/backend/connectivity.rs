use crate::rclone::backend::runtime::RuntimeStatus;
use crate::rclone::backend::{BackendManager, RcloneTransport};
use std::time::Duration;

/// Time a user-visible probe waits for a backend before calling it unreachable.
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

#[cfg(not(feature = "librclone"))]
const API_HEALTH_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HealthStatus {
    Healthy,
    AuthRequired,
    Unreachable,
}

/// Check if the selected backend answers the rclone version endpoint.
#[cfg(not(feature = "librclone"))]
pub(crate) async fn check_api_health(transport: &dyn RcloneTransport) -> HealthStatus {
    use crate::rclone::{backend::BackendError, endpoints::core};
    use log::{debug, warn};

    match transport
        .rpc_with_timeout(core::VERSION, None, API_HEALTH_TIMEOUT)
        .await
    {
        Ok(_) => {
            debug!("API health check: healthy");
            HealthStatus::Healthy
        }
        Err(BackendError::Rpc {
            status,
            ref message,
            endpoint: _,
        }) if status == 401 || status == 403 => {
            warn!("API health check: auth rejected (HTTP {status}): {message}");
            HealthStatus::AuthRequired
        }
        Err(e) => {
            debug!("API health check: unreachable ({e})");
            HealthStatus::Unreachable
        }
    }
}

/// Fetches `name`'s version, OS and config path and records them. Each request
/// gives up after `timeout`, and they run at the same time.
pub async fn check_connectivity(
    manager: &BackendManager,
    name: &str,
    transport: &dyn RcloneTransport,
    timeout: Duration,
) -> Result<(), String> {
    let backend = manager
        .get(name)
        .await
        .ok_or_else(|| crate::localized_error!("backendErrors.backend.notFound", "name" => name))?;

    let runtime_info = backend.fetch_runtime_info(transport, timeout).await;
    if let Some(error) = runtime_info.error_message() {
        return Err(error);
    }

    manager.set_runtime_info(name, runtime_info).await;
    Ok(())
}

/// Probes `name` and records the outcome, so a stored status never outlives the last probe.
/// A failure keeps the last known version and OS next to the error status.
pub async fn probe_backend(
    manager: &BackendManager,
    name: &str,
    transport: &dyn RcloneTransport,
    timeout: Duration,
) -> Result<(), String> {
    let result = check_connectivity(manager, name, transport, timeout).await;
    if let Err(error) = &result {
        manager
            .set_runtime_status(name, RuntimeStatus::Error(error.clone()))
            .await;
    }
    result
}

#[cfg(all(test, not(feature = "librclone")))]
mod tests {
    use super::*;
    use crate::rclone::backend::{BackendError, TransportKind};
    use crate::rclone::endpoints::core;
    use parking_lot::Mutex;
    use serde_json::{Value, json};

    struct HealthTransport(Mutex<Option<Result<Value, BackendError>>>);

    #[async_trait::async_trait]
    impl RcloneTransport for HealthTransport {
        async fn kind(&self) -> TransportKind {
            TransportKind::HttpDaemon
        }

        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&Value>,
        ) -> Result<Value, BackendError> {
            assert_eq!(endpoint, core::VERSION);
            assert!(payload.is_none());
            let response = self.0.lock().take();
            match response {
                Some(result) => result,
                None => std::future::pending().await,
            }
        }

        async fn read_file(
            &self,
            _remote: &str,
            _path: &str,
            _range: Option<(u64, Option<u64>)>,
        ) -> Result<Box<dyn tokio::io::AsyncRead + Unpin + Send>, BackendError> {
            panic!("health checks must not read files")
        }
    }

    #[tokio::test]
    async fn health_checks_classify_rpc_responses_and_transport_errors() {
        for (response, expected) in [
            (Ok(json!({"version": "v1.73.0"})), HealthStatus::Healthy),
            (Ok(Value::Null), HealthStatus::Healthy),
            (
                Err(BackendError::NotConnected("offline".into())),
                HealthStatus::Unreachable,
            ),
            (
                Err(BackendError::Timeout(API_HEALTH_TIMEOUT)),
                HealthStatus::Unreachable,
            ),
            (
                Err(BackendError::Other("connection failed".into())),
                HealthStatus::Unreachable,
            ),
        ] {
            let transport = HealthTransport(Mutex::new(Some(response)));
            assert_eq!(check_api_health(&transport).await, expected);
        }

        for status in [401, 403, 404, 500] {
            let transport = HealthTransport(Mutex::new(Some(Err(BackendError::Rpc {
                endpoint: core::VERSION.into(),
                status,
                message: "server response & 旅行".into(),
            }))));
            let expected = if status == 401 || status == 403 {
                HealthStatus::AuthRequired
            } else {
                HealthStatus::Unreachable
            };
            assert_eq!(check_api_health(&transport).await, expected);
        }
    }

    #[tokio::test]
    async fn health_check_times_out_when_the_transport_does_not_respond() {
        let transport = HealthTransport(Mutex::new(None));
        let started = std::time::Instant::now();
        let status = tokio::time::timeout(
            API_HEALTH_TIMEOUT + Duration::from_secs(1),
            check_api_health(&transport),
        )
        .await
        .expect("health check must enforce its timeout");
        assert_eq!(status, HealthStatus::Unreachable);
        assert!(started.elapsed() >= API_HEALTH_TIMEOUT);
    }
}
