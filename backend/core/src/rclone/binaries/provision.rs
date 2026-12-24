use std::path::PathBuf;

use log::{error, info, warn};
use tokio_util::sync::CancellationToken;

use crate::rclone::binaries::downloader::stream_download_to_file;
use crate::services::paths::AppPaths;
use crate::services::settings::operations::core::save_setting;
use crate::utils::archive::extract_rclone_zip;
use crate::utils::github_client;
use crate::utils::types::provision::ProvisionComponent;
use crate::utils::types::provision::ProvisionStage;
use crate::utils::types::provision::ProvisionState;
use crate::utils::types::provision::ProvisionStatus;
use crate::utils::types::state::RcloneState;

use super::util::{RCLONE_EXECUTABLE, get_arch, safe_copy_rclone, verify_rclone_sha256};

pub async fn provision_rclone(
    app_handle: crate::context::AppHandle,
    path: Option<String>,
) -> Result<String, String> {
    let os = std::env::consts::OS;
    let arch = get_arch();

    let install_dir = match path {
        Some(p) => PathBuf::from(p),
        None => AppPaths::from_app_handle(&app_handle)?.config_dir,
    };

    let os_name = match os {
        "macos" => "osx",
        "linux" => "linux",
        "windows" => "windows",
        _ => {
            return Err(crate::localized_error!(
                "backendErrors.rclone.unsupportedOS"
            ));
        }
    };

    let version = get_latest_rclone_version().await?;
    info!("Rclone target version: {version}");

    let cancel_token = CancellationToken::new();
    let provision_state = app_handle.state::<ProvisionState>();
    let _token_guard = provision_state.set_rclone_token(cancel_token.clone());

    let temp_dir = std::env::temp_dir().join("rclone_temp");
    std::fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temp directory: {e}"))?;

    let zip_file_name = rclone_zip_name(&version, os_name, &arch);
    let zip_file_path = temp_dir.join(&zip_file_name);
    let download_url = rclone_zip_url(&version, &zip_file_name);

    let rclone_state = app_handle.state::<RcloneState>();
    if let Err(e) = stream_download_to_file(
        &app_handle,
        &rclone_state.client,
        &download_url,
        &zip_file_path,
        ProvisionComponent::Rclone,
        Some(cancel_token),
    )
    .await
    {
        let _ = std::fs::remove_dir_all(&temp_dir);
        return Err(e);
    }

    let zip_len = std::fs::metadata(&zip_file_path)
        .map(|m| m.len())
        .unwrap_or(0);

    // Stage: Verifying
    provision_state.set_stage(
        ProvisionComponent::Rclone,
        ProvisionStage::Verifying,
        zip_len,
        None,
    );

    match verify_rclone_sha256(&temp_dir, &version, &zip_file_name).await {
        Ok(()) => info!("SHA256 hash verified"),
        Err(err) => {
            error!("SHA256 verification failed: {err}");
            let _ = std::fs::remove_dir_all(&temp_dir);
            provision_state.set_stage(
                ProvisionComponent::Rclone,
                ProvisionStage::Error,
                zip_len,
                Some(err.clone()),
            );
            return Err(err);
        }
    }

    // Stage: Extracting
    provision_state.set_stage(
        ProvisionComponent::Rclone,
        ProvisionStage::Extracting,
        zip_len,
        None,
    );

    let extract_path = temp_dir.join("rclone");
    if let Err(e) = extract_rclone_zip(&zip_file_path, &extract_path) {
        let _ = std::fs::remove_dir_all(&temp_dir);
        provision_state.set_stage(
            ProvisionComponent::Rclone,
            ProvisionStage::Error,
            zip_len,
            Some(e.clone()),
        );
        return Err(e);
    }
    let _ = std::fs::remove_file(&zip_file_path);

    let binary_name = RCLONE_EXECUTABLE;
    let extracted_path = extract_path
        .join(format!("rclone-{version}-{os_name}-{arch}"))
        .join(binary_name);

    if !extracted_path.exists() {
        let _ = std::fs::remove_dir_all(&temp_dir);
        let err = crate::localized_error!("backendErrors.rclone.binaryNotFound");
        provision_state.set_stage(
            ProvisionComponent::Rclone,
            ProvisionStage::Error,
            zip_len,
            Some(err.clone()),
        );
        return Err(err);
    }

    // Stage: Installing
    provision_state.set_stage(
        ProvisionComponent::Rclone,
        ProvisionStage::Installing,
        zip_len,
        None,
    );

    info!(
        "Rclone binary verified. Copying to {}...",
        install_dir.display()
    );

    if let Err(e) = safe_copy_rclone(&extracted_path, &install_dir, binary_name) {
        let _ = std::fs::remove_dir_all(&temp_dir);
        provision_state.set_stage(
            ProvisionComponent::Rclone,
            ProvisionStage::Error,
            zip_len,
            Some(e.clone()),
        );
        return Err(e);
    }

    // Clean up temporary extraction folder
    let _ = std::fs::remove_dir_all(&temp_dir);

    // Store the full path to the binary file, not the directory.
    let binary_path = install_dir.join(binary_name);
    let binary_path_str = binary_path
        .to_str()
        .ok_or_else(|| crate::localized_error!("backendErrors.rclone.binaryNotFound"))?;

    if let Err(e) = save_setting(
        app_handle.clone(),
        "core".to_string(),
        "rclone_binary".to_string(),
        serde_json::json!(binary_path_str),
    )
    .await
    {
        error!("Failed to save settings: {e}");
    }

    info!("Rclone installed at {}", binary_path.display());

    // Stage: Completed
    provision_state.set_stage(
        ProvisionComponent::Rclone,
        ProvisionStage::Completed,
        zip_len,
        None,
    );

    Ok(crate::localized_success!("backendSuccess.rclone.updated", "channel" => "stable"))
}

pub async fn cancel_provision_rclone(app_handle: crate::context::AppHandle) -> Result<(), String> {
    let provision_state = app_handle.state::<ProvisionState>();
    if provision_state.cancel_rclone() {
        info!("Cancelling rclone provisioning download");
    }
    Ok(())
}

pub fn get_provision_status(
    app_handle: crate::context::AppHandle,
) -> Result<ProvisionStatus, String> {
    let provision_state = app_handle.state::<ProvisionState>();
    Ok(provision_state.get_status())
}

fn rclone_zip_name(version: &str, os_name: &str, arch: &str) -> String {
    format!("rclone-{version}-{os_name}-{arch}.zip")
}

fn rclone_zip_url(version: &str, zip_file_name: &str) -> String {
    format!("https://downloads.rclone.org/{version}/{zip_file_name}")
}

/// rclone's own record of its latest stable release. It is served from the
/// same host as the downloads and has no rate limit, unlike the GitHub API.
const RCLONE_VERSION_URL: &str = "https://downloads.rclone.org/version.txt";

/// Get the latest rclone version from GitHub releases, or from
/// downloads.rclone.org when GitHub refuses (most often its unauthenticated
/// rate limit of 60 requests per hour).
pub async fn get_latest_rclone_version() -> Result<String, String> {
    latest_version_with_fallback(
        async {
            github_client::get_latest_release("rclone", "rclone")
                .await
                .map(|release| release.tag_name)
                .map_err(|e| e.to_string())
        },
        fetch_version_txt(),
    )
    .await
}

/// Takes the GitHub answer when there is one and asks downloads.rclone.org
/// otherwise. When both fail, the error tells the user how to go on without
/// the automatic install.
async fn latest_version_with_fallback(
    github: impl std::future::Future<Output = Result<String, String>>,
    fallback: impl std::future::Future<Output = Result<String, String>>,
) -> Result<String, String> {
    let github_error = match github.await {
        Ok(version) => return Ok(version),
        Err(e) => e,
    };
    warn!(
        "GitHub lookup of the latest rclone version failed ({github_error}); trying {RCLONE_VERSION_URL}"
    );
    fallback.await.map_err(|fallback_error| {
        error!(
            "Could not get the latest rclone version from {RCLONE_VERSION_URL}: {fallback_error}"
        );
        crate::localized_error!(
            "backendErrors.rclone.latestVersionUnavailable",
            "github" => github_error,
            "fallback" => fallback_error
        )
    })
}

async fn fetch_version_txt() -> Result<String, String> {
    let text = crate::utils::http_client::client_builder()
        .build()
        .map_err(|e| e.to_string())?
        .get(RCLONE_VERSION_URL)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    parse_version_txt(&text).ok_or_else(|| format!("unexpected version.txt contents: {text:?}"))
}

/// `rclone v1.76.1` → `v1.76.1`. Only a plain `v`-prefixed version is accepted,
/// because it becomes part of the download URL and file names.
fn parse_version_txt(text: &str) -> Option<String> {
    let mut parts = text.split_whitespace();
    let (name, version) = (parts.next()?, parts.next()?);
    let valid = name == "rclone"
        && parts.next().is_none()
        && version.strip_prefix('v').is_some_and(|rest| {
            rest.starts_with(|c: char| c.is_ascii_digit())
                && rest
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        });
    valid.then(|| version.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_txt_gives_the_tag() {
        assert_eq!(
            parse_version_txt("rclone v1.76.1\n").as_deref(),
            Some("v1.76.1")
        );
        assert_eq!(
            parse_version_txt("rclone v1.70.0").as_deref(),
            Some("v1.70.0")
        );
    }

    #[test]
    fn version_txt_rejects_anything_else() {
        for text in [
            "",
            "rclone",
            "v1.76.1",
            "rclone 1.76.1",
            "rclone v",
            "rclone v1.76.1 extra",
            "rclone v1.76.1/../x",
            "<html>Not found</html>",
            "other v1.76.1",
        ] {
            assert_eq!(parse_version_txt(text), None, "{text:?}");
        }
    }

    #[test]
    fn download_url_uses_the_version_folder_on_downloads_rclone_org() {
        let name = rclone_zip_name("v1.76.1", "linux", "amd64");
        assert_eq!(name, "rclone-v1.76.1-linux-amd64.zip");
        assert_eq!(
            rclone_zip_url("v1.76.1", &name),
            "https://downloads.rclone.org/v1.76.1/rclone-v1.76.1-linux-amd64.zip"
        );
        assert_eq!(
            rclone_zip_name("v1.76.1", "osx", "arm64"),
            "rclone-v1.76.1-osx-arm64.zip"
        );
    }

    #[tokio::test]
    async fn github_answer_is_used_without_asking_the_fallback() {
        let version = latest_version_with_fallback(async { Ok("v1.76.1".to_owned()) }, async {
            panic!("fallback must not run when GitHub answers")
        })
        .await;
        assert_eq!(version.as_deref(), Ok("v1.76.1"));
    }

    #[tokio::test]
    async fn rate_limited_github_falls_back_to_downloads_rclone_org() {
        let version = latest_version_with_fallback(
            async { Err(github_client::Error::RateLimitExceeded.to_string()) },
            async { Ok("v1.76.1".to_owned()) },
        )
        .await;
        assert_eq!(version.as_deref(), Ok("v1.76.1"));
    }

    #[tokio::test]
    async fn both_sources_failing_gives_the_localized_guidance() {
        let error = latest_version_with_fallback(
            async { Err(github_client::Error::RateLimitExceeded.to_string()) },
            async { Err("connection refused".to_owned()) },
        )
        .await
        .unwrap_err();
        let error: serde_json::Value = serde_json::from_str(&error).unwrap();
        assert_eq!(
            error["key"],
            "backendErrors.rclone.latestVersionUnavailable"
        );
        assert_eq!(error["params"]["github"], "GitHub API rate limit exceeded");
        assert_eq!(error["params"]["fallback"], "connection refused");
    }
}
