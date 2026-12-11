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
    setup_allowed: bool,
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
    #[cfg(windows)]
    let setup_allowed = supported
        && !helper.as_ref().is_some_and(|status| status.ready)
        && windows::require_protected_executable().await.is_ok();
    #[cfg(not(windows))]
    let setup_allowed = false;
    Ok(Availability {
        supported,
        setup_allowed,
        helper,
    })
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

    pub async fn interrupted(&self) -> bool {
        #[cfg(windows)]
        {
            self.inner.interrupted().await
        }
        #[cfg(not(windows))]
        {
            false
        }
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

pub(crate) fn validate_sources(
    sources: &[String],
    local: bool,
    windows: bool,
) -> Result<Vec<String>, String> {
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

#[cfg(windows)]
pub(crate) fn unverified_destination() -> String {
    crate::localized_error!("backendErrors.backup.vssDestinationUnverified")
}

/// Resolve junctions and short names, including the existing parent of a new target.
#[cfg(windows)]
pub(crate) fn canonical_windows_path(input: &str) -> Result<String, String> {
    use std::path::Path;
    let input = validate_sources(&[input.into()], true, true)
        .map_err(|_| unverified_destination())?
        .remove(0);
    let mut path = Path::new(&input);
    let mut missing = Vec::new();
    let mut resolved = loop {
        match std::fs::canonicalize(path) {
            Ok(resolved) => break resolved,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                // A dangling junction cannot be treated as a new directory.
                if std::fs::symlink_metadata(path).is_ok() {
                    return Err(unverified_destination());
                }
                let name = path.file_name().ok_or_else(unverified_destination)?;
                if name.to_str().is_none_or(|name| name.ends_with(['.', ' '])) {
                    return Err(unverified_destination());
                }
                missing.push(name);
                path = path.parent().ok_or_else(unverified_destination)?;
            }
            Err(_) => return Err(unverified_destination()),
        }
    };
    for name in missing.into_iter().rev() {
        resolved.push(name);
    }
    let path = resolved
        .to_str()
        .and_then(|path| path.strip_prefix(r"\\?\"))
        .filter(|path| path.as_bytes().get(1..3) == Some(b":\\"))
        .ok_or_else(unverified_destination)?;
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    let root: Vec<_> = path[..3].encode_utf16().chain(Some(0)).collect();
    // Reject mapped network drives, even if an existing parent canonicalizes.
    const DRIVE_FIXED: u32 = 3;
    if unsafe { GetDriveTypeW(root.as_ptr()) } != DRIVE_FIXED {
        return Err(unverified_destination());
    }
    Ok(path.to_string())
}

#[cfg(windows)]
pub(crate) fn canonical_paths_overlap(a: &str, b: &str) -> bool {
    use windows_sys::Win32::Globalization::{CSTR_EQUAL, CompareStringOrdinal};

    fn contains(parent: &[u16], path: &[u16]) -> bool {
        let Some(prefix) = path.get(..parent.len()) else {
            return false;
        };
        let Ok(len) = i32::try_from(parent.len()) else {
            return false;
        };
        let separator = u16::from(b'\\');
        let at_boundary = parent.last() == Some(&separator)
            || path.get(parent.len()).is_none_or(|ch| *ch == separator);
        at_boundary
            && unsafe { CompareStringOrdinal(parent.as_ptr(), len, prefix.as_ptr(), len, 1) }
                == CSTR_EQUAL
    }

    let a: Vec<_> = a.encode_utf16().collect();
    let b: Vec<_> = b.encode_utf16().collect();
    contains(&a, &b) || contains(&b, &a)
}

pub async fn prepare(
    sources: &[String],
    local: bool,
    windows: bool,
    wait: bool,
) -> Result<Arc<Session>, String> {
    let sources = validate_sources(sources, local, windows)?;
    #[cfg(windows)]
    {
        let (inner, sources) = windows::prepare(&sources, wait).await?;
        Ok(Arc::new(Session { inner, sources }))
    }
    #[cfg(not(windows))]
    {
        let _ = (sources, wait);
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

#[cfg(windows)]
pub(crate) async fn maintain_on_startup() {
    if let Err(error) = windows::maintain().await {
        log::warn!("VSS startup maintenance failed: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn canonical_destination_sees_the_live_source_through_a_junction() {
        let fixture = tempfile::tempdir().unwrap();
        let source = fixture.path().join("Source");
        let alias = fixture.path().join("Alias");
        std::fs::create_dir(&source).unwrap();
        let junction = std::process::Command::new("cmd.exe")
            .current_dir(fixture.path())
            .args(["/d", "/c", "mklink", "/J", "Alias", "Source"])
            .output()
            .unwrap();
        assert!(junction.status.success(), "{:?}", junction);
        let physical = canonical_windows_path(source.to_str().unwrap()).unwrap();
        let alias_child = canonical_windows_path(alias.join("new").to_str().unwrap()).unwrap();
        assert!(canonical_paths_overlap(&physical, &alias_child));
        let separate =
            canonical_windows_path(fixture.path().join("Sources").to_str().unwrap()).unwrap();
        assert!(!canonical_paths_overlap(&physical, &separate));
    }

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
        assert!(
            prepare(&["D:\\source".into()], true, true, false)
                .await
                .is_err()
        );
    }
}
