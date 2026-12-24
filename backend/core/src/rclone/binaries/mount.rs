use crate::rclone::binaries::downloader::stream_download_to_file;
use crate::services::bridge;
use crate::utils::github_client;
use crate::utils::types::events::MOUNT_PLUGIN_INSTALLED;
use crate::utils::types::provision::ProvisionComponent;
use crate::utils::types::provision::ProvisionStage;
use crate::utils::types::provision::ProvisionState;
use crate::utils::types::updater::UpdaterError;
use tokio_util::sync::CancellationToken;

#[cfg(target_os = "macos")]
fn check_installed() -> bool {
    use std::path::Path;

    let fuse_t = [
        "/Library/Application Support/fuse-t",
        "/Library/Frameworks/FuseT.framework",
        "/usr/local/bin/mount_fuse-t",
    ]
    .iter()
    .any(|p| Path::new(p).exists());

    let macfuse = [
        "/Library/Receipts/MacFUSE.pkg",
        "/Library/Filesystems/macfuse.fs",
        "/usr/local/bin/mount_macfuse",
    ]
    .iter()
    .any(|p| Path::new(p).exists());

    log::debug!("macOS: FUSE-T={fuse_t}, MacFUSE={macfuse}");
    fuse_t || macfuse
}

#[cfg(target_os = "windows")]
fn check_installed() -> bool {
    use std::path::Path;

    if [
        "C:\\Program Files\\WinFsp",
        "C:\\Program Files (x86)\\WinFsp",
        "C:\\Windows\\System32\\drivers\\winfsp.sys",
    ]
    .iter()
    .any(|p| Path::new(p).exists())
    {
        log::debug!("Windows: WinFsp found via path");
        return true;
    }

    let via_service = std::process::Command::new("sc")
        .args(["query", "WinFsp.Launcher"])
        .output()
        .is_ok_and(|o| {
            o.status.success() && String::from_utf8_lossy(&o.stdout).contains("WinFsp.Launcher")
        });

    log::debug!("Windows: WinFsp service={via_service}");
    via_service
}

pub fn check_mount_plugin_installed() -> bool {
    check_installed()
}

struct MountPluginInfo {
    download_url: String,
    filename: String,
}

#[cfg(target_os = "windows")]
async fn get_latest_mount_plugin() -> Result<MountPluginInfo, String> {
    let release = github_client::get_latest_release("winfsp", "winfsp")
        .await
        .map_err(|e| UpdaterError::from(e).localized())?;

    let asset = release
        .assets
        .iter()
        .find(|a| a.name.ends_with(".msi"))
        .ok_or_else(|| {
            crate::localized_error!(
                "backendErrors.rclone.releaseFileMissing",
                "release" => format!("WinFsp {}", release.tag_name),
                "file" => "*.msi"
            )
        })?;

    log::info!("WinFsp {}", release.tag_name);
    Ok(MountPluginInfo {
        download_url: asset.browser_download_url.clone(),
        filename: asset.name.clone(),
    })
}

#[cfg(target_os = "macos")]
async fn get_latest_mount_plugin() -> Result<MountPluginInfo, String> {
    let release = github_client::get_latest_release("macos-fuse-t", "fuse-t")
        .await
        .map_err(|e| UpdaterError::from(e).localized())?;

    let asset = release
        .assets
        .iter()
        .find(|a| a.name.ends_with(".pkg"))
        .ok_or_else(|| {
            crate::localized_error!(
                "backendErrors.rclone.releaseFileMissing",
                "release" => format!("FUSE-T {}", release.tag_name),
                "file" => "*.pkg"
            )
        })?;

    log::info!("FUSE-T {}", release.tag_name);
    Ok(MountPluginInfo {
        download_url: asset.browser_download_url.clone(),
        filename: asset.name.clone(),
    })
}

async fn run_install(
    app_handle: &crate::context::AppHandle,
    info: MountPluginInfo,
) -> Result<String, String> {
    let cancel_token = CancellationToken::new();
    let provision_state = app_handle.state::<ProvisionState>();
    let _token_guard = provision_state.set_mount_plugin_token(cancel_token.clone());

    let installed = download_and_install(app_handle, info, &cancel_token).await;
    if let Err(e) = &installed {
        provision_state.fail(ProvisionComponent::MountPlugin, &cancel_token, e);
    }
    installed
}

async fn download_and_install(
    app_handle: &crate::context::AppHandle,
    info: MountPluginInfo,
    cancel_token: &CancellationToken,
) -> Result<String, String> {
    let tmp = std::env::temp_dir().join("rclone_temp");
    std::fs::create_dir_all(&tmp)
        .map_err(|e| crate::localized_error!("backendErrors.file.ioError", "error" => e))?;

    let local_file = tmp.join(&info.filename);
    let size = stream_download_to_file(
        app_handle,
        &info.download_url,
        &local_file,
        ProvisionComponent::MountPlugin,
        cancel_token,
    )
    .await?;
    let provision_state = app_handle.state::<ProvisionState>();
    let enter =
        |stage| provision_state.set_stage(ProvisionComponent::MountPlugin, stage, size, None);

    enter(ProvisionStage::Installing);
    let result = install_with_elevation(&local_file).await;
    let _ = std::fs::remove_file(&local_file);
    result?;

    for attempt in 1..=5 {
        if check_mount_plugin_installed() {
            bridge::emit(MOUNT_PLUGIN_INSTALLED, ());
            enter(ProvisionStage::Completed);
            return Ok(crate::localized_success!(
                "backendSuccess.rclone.mountPluginInstalled"
            ));
        }
        log::debug!("Post-install verification {attempt}/5 failed, retrying in 1s...");
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
    Err(crate::localized_error!(
        "backendErrors.rclone.mountPluginVerificationFailed"
    ))
}

pub async fn install_mount_plugin(app_handle: crate::context::AppHandle) -> Result<String, String> {
    run_install(&app_handle, get_latest_mount_plugin().await?).await
}

pub async fn cancel_mount_plugin_install(
    app_handle: crate::context::AppHandle,
) -> Result<(), String> {
    let provision_state = app_handle.state::<ProvisionState>();
    if provision_state.cancel_mount_plugin() {
        log::info!("Cancelling mount plugin download");
    }
    Ok(())
}

async fn install_with_elevation(file_path: &std::path::Path) -> Result<(), String> {
    let path_str = file_path.to_string_lossy();
    let not_started = |command: &str, error: std::io::Error| {
        crate::localized_error!(
            "backendErrors.workflow.spawnFailed",
            "command" => command,
            "error" => error
        )
    };

    #[cfg(target_os = "macos")]
    let output = {
        let script = crate::utils::process::command::as_administrator(&format!(
            "installer -pkg {} -target /",
            crate::utils::process::command::shell_quote(&path_str)
        ));
        crate::utils::process::command::command("osascript")
            .args(["-e", &script])
            .output()
            .await
            .map_err(|e| not_started("osascript", e))?
    };

    #[cfg(target_os = "windows")]
    let output = {
        // MSIRESTARTMANAGERCONTROL=Disable: without it Windows Restart Manager closes every
        // process holding WinFsp files, which includes this app and its rclone engine.
        let ps_command = format!(
            "Start-Process -FilePath 'msiexec' -ArgumentList '/i \"{}\" /qn /norestart REBOOT=ReallySuppress MSIRESTARTMANAGERCONTROL=Disable' -Verb RunAs -Wait -WindowStyle Hidden",
            path_str.replace("'", "''")
        );
        let args = [
            "-NoProfile",
            "-NonInteractive",
            "-NoLogo",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &ps_command,
        ];

        // Try pwsh (PowerShell 7+), fall back to the legacy inbox powershell.exe
        match crate::utils::process::command::command("pwsh")
            .args(args)
            .output()
            .await
        {
            Ok(out) => out,
            Err(_) => {
                log::debug!("pwsh unavailable, falling back to powershell.exe");
                crate::utils::process::command::command("powershell")
                    .args(args)
                    .output()
                    .await
                    .map_err(|e| not_started("powershell", e))?
            }
        }
    };

    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(match stderr.trim() {
        "" => output.status.to_string(),
        reason => reason.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_check_mount_plugin_installed_no_panic() {
        let _ = check_mount_plugin_installed();
    }

    #[test]
    fn test_windows_path_escaping() {
        assert_eq!(
            "C:\\Users\\test\\file.msi".replace("'", "''"),
            "C:\\Users\\test\\file.msi"
        );
        assert_eq!(
            "C:\\it's here\\file.msi".replace("'", "''"),
            "C:\\it''s here\\file.msi"
        );
    }

    #[test]
    fn test_macos_path_escaping() {
        assert_eq!(
            "/tmp/fuse-t's-installer.pkg".replace("'", "'\\''"),
            "/tmp/fuse-t'\\''s-installer.pkg"
        );
    }
}
