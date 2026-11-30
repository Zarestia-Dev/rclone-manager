use crate::rclone::backend::runtime::RuntimeStatus;
use crate::rclone::backend::{BackendManager, RcloneTransport};

/// Time a user-visible probe waits for a backend before calling it unreachable.
pub const PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// Fetches `name`'s version, OS and config path and records them. Each request
/// gives up after `timeout`, and they run at the same time.
pub async fn check_connectivity(
    manager: &BackendManager,
    name: &str,
    transport: &dyn RcloneTransport,
    timeout: std::time::Duration,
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
    timeout: std::time::Duration,
) -> Result<(), String> {
    let result = check_connectivity(manager, name, transport, timeout).await;
    if let Err(error) = &result {
        manager
            .set_runtime_status(name, RuntimeStatus::Error(error.clone()))
            .await;
    }
    result
}
