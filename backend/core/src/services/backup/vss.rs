//! A privileged helper owns VSS snapshots; the ordinary app only gets a read lease.
//! The helper has no schedule and never receives rclone configuration or credentials.
use std::sync::Arc;

use crate::{context::AppHandle, rclone::backend::BackendManager};

#[cfg(windows)]
#[path = "vss/windows.rs"]
mod windows;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperStatus {
    pub ready: bool,
    pub busy: bool,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Availability {
    supported: bool,
    helper: Option<HelperStatus>,
}

pub(crate) const fn is_supported(host_windows: bool, local_rclone: bool) -> bool {
    host_windows && local_rclone
}

/// Query the host that owns the rclone process, regardless of the UI transport.
pub async fn get_vss_availability(
    app: AppHandle,
    backend_name: String,
) -> Result<Availability, String> {
    let backend = app
        .state::<BackendManager>()
        .get_active_checked(Some(&backend_name))
        .await?;
    let supported = is_supported(cfg!(windows), backend.is_local);
    #[cfg(windows)]
    let helper = if supported {
        helper_status().await.ok()
    } else {
        None
    };
    #[cfg(not(windows))]
    let helper = None;
    Ok(Availability { supported, helper })
}

#[derive(Debug)]
pub struct Session {
    #[cfg(windows)]
    inner: windows::Lease,
    sources: Vec<String>,
}

impl Session {
    #[must_use]
    pub fn sources(&self) -> &[String] {
        &self.sources
    }

    /// Confirm removal of this run’s snapshot before reporting success.
    pub async fn finish(&self) -> Result<(), String> {
        #[cfg(windows)]
        {
            self.inner.finish().await
        }
        #[cfg(not(windows))]
        {
            Err(unsupported())
        }
    }
}

fn unsupported() -> String {
    crate::localized_error!("backendErrors.backup.vssUnsupported")
}

fn invalid_source() -> String {
    crate::localized_error!("backendErrors.backup.vssSourceInvalid")
}

fn validate_sources(sources: &[String], local: bool, windows: bool) -> Result<Vec<String>, String> {
    if !is_supported(windows, local) {
        return Err(unsupported());
    }
    if sources.is_empty() || sources.len() > 128 {
        return Err(invalid_source());
    }
    let mut drive = None;
    sources
        .iter()
        .map(|source| {
            let path = source.replace('/', "\\");
            let bytes = path.as_bytes();
            if bytes.len() < 3
                || !bytes[0].is_ascii_alphabetic()
                || bytes[1] != b':'
                || bytes[2] != b'\\'
                || bytes.get(3) == Some(&b'\\')
                || path.chars().any(char::is_control)
                || path[2..].contains(':')
                || path[3..]
                    .split('\\')
                    .any(|part| part == "." || part == "..")
            {
                return Err(invalid_source());
            }
            let current = bytes[0].to_ascii_lowercase();
            if drive.is_some_and(|first| first != current) {
                return Err(invalid_source());
            }
            drive = Some(current);
            Ok(path)
        })
        .collect()
}

pub async fn prepare(
    sources: &[String],
    local: bool,
    windows: bool,
) -> Result<Arc<Session>, String> {
    let sources = validate_sources(sources, local, windows)?;
    #[cfg(windows)]
    {
        let (inner, sources) = windows::prepare(&sources).await?;
        Ok(Arc::new(Session { inner, sources }))
    }
    #[cfg(not(windows))]
    {
        let _ = sources;
        Err(unsupported())
    }
}

#[cfg(windows)]
pub async fn helper_status() -> Result<HelperStatus, String> {
    windows::status().await
}

#[cfg(all(windows, feature = "desktop"))]
pub async fn enable_helper() -> Result<HelperStatus, String> {
    windows::enable().await
}

#[cfg(all(windows, feature = "desktop"))]
pub async fn enable_helper_for_active(
    app: AppHandle,
    backend_name: String,
) -> Result<HelperStatus, String> {
    let backend = app
        .state::<BackendManager>()
        .get_active_checked(Some(&backend_name))
        .await?;
    if !is_supported(cfg!(windows), backend.is_local) {
        return Err(unsupported());
    }
    enable_helper().await
}

/// Local setup and removal entry point for the Windows helper.
#[cfg(windows)]
pub async fn run_helper_command_if_requested() {
    windows::run_helper_command_if_requested().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn availability_requires_both_windows_and_local_rclone() {
        for (host_windows, local) in [(false, false), (false, true), (true, false)] {
            assert!(!is_supported(host_windows, local));
        }
        assert!(is_supported(true, true));
    }

    #[tokio::test]
    async fn availability_rejects_stale_backend_selection() {
        let app = AppHandle::default();
        app.manage(BackendManager::new());
        assert!(
            get_vss_availability(app, "Previous backend".into())
                .await
                .is_err()
        );
    }

    #[test]
    fn accepts_multiple_folders_only_on_the_same_local_windows_volume() {
        assert_eq!(
            validate_sources(
                &["D:/BackupData".into(), "d:\\Other folder\\Žlté".into()],
                true,
                true
            )
            .unwrap(),
            ["D:\\BackupData", "d:\\Other folder\\Žlté"]
        );
        assert!(validate_sources(&["D:\\a".into(), "E:\\b".into()], true, true).is_err());
    }

    #[test]
    fn invalid_or_remote_sources_are_rejected_without_a_helper_call() {
        for source in [
            "",
            "D:relative",
            "D:\\\\source",
            "D://source",
            "NAS:folder",
            "\\\\server\\share",
            "\\\\?\\GLOBALROOT\\Device\\x",
            "D:\\source\\..",
            "D:\\a\\.\\b",
            "D:\\a:stream",
            "D:\\a\nb",
        ] {
            assert!(
                validate_sources(&[source.into()], true, true).is_err(),
                "{source}"
            );
        }
        assert!(validate_sources(&[], true, true).is_err());
        assert!(validate_sources(&["D:\\source".into()], false, true).is_err());
        assert!(validate_sources(&["D:\\source".into()], true, false).is_err());
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn unsupported_host_never_falls_back_to_live_files() {
        assert!(prepare(&["D:\\source".into()], true, true).await.is_err());
    }
}
