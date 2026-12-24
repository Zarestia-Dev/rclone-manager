use std::path::Path;
use std::time::{Duration, Instant};

use log::debug;
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::context::AppHandle;
use crate::utils::http_client::DOWNLOAD_CLIENT;
use crate::utils::types::provision::{
    ProvisionComponent, ProvisionProgressPayload, ProvisionStage, ProvisionState,
};

const REPORT_INTERVAL: Duration = Duration::from_millis(150);

/// Downloads `url` into `dest_path`, reporting the progress of `component`, and returns the
/// size of the file. Nothing is left of a download that fails or is cancelled.
pub async fn stream_download_to_file(
    app_handle: &AppHandle,
    url: &str,
    dest_path: &Path,
    component: ProvisionComponent,
    cancel_token: &CancellationToken,
) -> Result<u64, String> {
    debug!("Downloading {url} to {}", dest_path.display());
    let provision_state = app_handle.state::<ProvisionState>();

    let download = async {
        let request_failed = |e: reqwest::Error| crate::localized_error!("backendErrors.request.failed", "error" => e);
        let io_failed =
            |e: std::io::Error| crate::localized_error!("backendErrors.file.ioError", "error" => e);

        let mut response = DOWNLOAD_CLIENT
            .get(url)
            .send()
            .await
            .map_err(request_failed)?;
        if !response.status().is_success() {
            return Err(crate::localized_error!(
                "backendErrors.rclone.downloadFailed",
                "error" => format!("HTTP {}", response.status())
            ));
        }

        let total_bytes = response.content_length();
        let report = |downloaded_bytes| {
            provision_state.update_progress(ProvisionProgressPayload {
                component: component.clone(),
                stage: ProvisionStage::Downloading,
                downloaded_bytes,
                total_bytes,
                error: None,
            });
        };
        report(0);

        let mut file = tokio::fs::File::create(dest_path)
            .await
            .map_err(io_failed)?;
        let mut downloaded_bytes = 0;
        let mut last_report = Instant::now();
        while let Some(chunk) = response.chunk().await.map_err(request_failed)? {
            file.write_all(&chunk).await.map_err(io_failed)?;
            downloaded_bytes += chunk.len() as u64;
            if last_report.elapsed() >= REPORT_INTERVAL {
                report(downloaded_bytes);
                last_report = Instant::now();
            }
        }
        file.flush().await.map_err(io_failed)?;
        report(downloaded_bytes);
        Ok(downloaded_bytes)
    };

    let result = tokio::select! {
        result = download => result,
        () = cancel_token.cancelled() => {
            Err(crate::localized_error!("backendErrors.rclone.downloadCancelled"))
        }
    };
    if result.is_err() {
        let _ = tokio::fs::remove_file(dest_path).await;
    }
    result
}
