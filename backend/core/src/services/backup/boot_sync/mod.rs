use crate::context::AppHandle;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[cfg(any(all(windows, target_arch = "x86_64", not(feature = "librclone")), test))]
mod plan;

#[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
mod windows;

#[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
pub use windows::{handle_startup_args, startup_owns_profile};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootSyncRequest {
    remote: String,
    profile: String,
    backend: String,
    config_path: PathBuf,
    config_password: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootSyncStatus {
    supported: bool,
    prepared: bool,
    task_path: Option<PathBuf>,
    task_result: Option<i32>,
    task_state: Option<BootSyncTaskState>,
    task_details: Option<BootSyncTaskDetails>,
    approval_state: Option<BootSyncApprovalState>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct BootSyncTaskDetails {
    account_sid: String,
    command: String,
    arguments: String,
    boot_delay_secs: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum BootSyncApprovalState {
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    Current,
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    ReapprovalRequired,
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    Invalid,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum BootSyncTaskState {
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    Missing,
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    Matching,
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    Mismatch,
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    Disabled,
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    Unavailable,
}

pub async fn get_status(
    app: AppHandle,
    remote: String,
    profile: String,
    backend: String,
) -> Result<BootSyncStatus, String> {
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    return windows::status(&app, &remote, &profile, &backend).await;

    #[cfg(not(all(windows, target_arch = "x86_64", not(feature = "librclone"))))]
    {
        let _ = (app, remote, profile, backend);
        Ok(BootSyncStatus {
            supported: false,
            prepared: false,
            task_path: None,
            task_result: None,
            task_state: None,
            task_details: None,
            approval_state: None,
        })
    }
}

pub async fn reapprove(
    app: AppHandle,
    remote: String,
    profile: String,
    backend: String,
) -> Result<(), String> {
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    return windows::reapprove(&app, &remote, &profile, &backend).await;

    #[cfg(not(all(windows, target_arch = "x86_64", not(feature = "librclone"))))]
    {
        let _ = (app, remote, profile, backend);
        Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ))
    }
}

pub async fn prepare(app: AppHandle, request: BootSyncRequest) -> Result<PathBuf, String> {
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    return windows::prepare(&app, request).await;

    #[cfg(not(all(windows, target_arch = "x86_64", not(feature = "librclone"))))]
    {
        let BootSyncRequest {
            remote,
            profile,
            backend,
            config_path,
            config_password,
        } = request;
        drop((app, remote, profile, backend, config_path, config_password));
        Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ))
    }
}

pub async fn forget(
    app: AppHandle,
    remote: String,
    profile: String,
    backend: String,
) -> Result<(), String> {
    #[cfg(all(windows, target_arch = "x86_64", not(feature = "librclone")))]
    return windows::forget(&app, &remote, &profile, &backend).await;

    #[cfg(not(all(windows, target_arch = "x86_64", not(feature = "librclone"))))]
    {
        let _ = (app, remote, profile, backend);
        Err(crate::localized_error!(
            "backendErrors.bootSync.unsupported"
        ))
    }
}

#[cfg(all(
    test,
    not(all(windows, target_arch = "x86_64", not(feature = "librclone")))
))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn unsupported_host_rejects_enrollment_without_touching_files() {
        let app = AppHandle::default();
        let root = tempfile::tempdir().unwrap();
        let request = BootSyncRequest {
            remote: "target".into(),
            profile: "Sync".into(),
            backend: "local".into(),
            config_path: root.path().join("config"),
            config_password: "synthetic input".into(),
        };
        assert!(
            !get_status(app.clone(), "target".into(), "Sync".into(), "local".into())
                .await
                .unwrap()
                .supported
        );
        assert!(prepare(app, request).await.is_err());
        assert_eq!(root.path().read_dir().unwrap().count(), 0);
    }
}
