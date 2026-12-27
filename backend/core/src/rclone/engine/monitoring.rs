use crate::context::AppHandle;
use log::debug;
use std::time::Duration;

pub use crate::rclone::backend::connectivity::HealthStatus;
use crate::rclone::backend::connectivity::check_api_health;
use crate::utils::types::state::{RcApiEngine, RcloneState};

/// rcd usually answers within a couple of hundred milliseconds, so the first
/// probes are close together and back off to the slow interval for a stuck start.
const API_READY_POLL_START: Duration = Duration::from_millis(25);
const API_READY_POLL_MAX: Duration = Duration::from_millis(500);

fn next_ready_poll(current: Duration) -> Duration {
    (current * 2).min(API_READY_POLL_MAX)
}

impl RcApiEngine {
    pub async fn check_api_health_with_status(app: &AppHandle) -> HealthStatus {
        let transport = app.state::<RcloneState>().transport.clone();

        check_api_health(transport.as_ref()).await
    }

    pub async fn wait_until_ready(
        &mut self,
        app: &AppHandle,
        timeout_secs: u64,
    ) -> Result<(), WaitReadyError> {
        let timeout = Duration::from_secs(timeout_secs);
        debug!("Waiting for API to be ready (timeout: {timeout_secs}s)");

        let check_future = async {
            let mut poll = API_READY_POLL_START;
            loop {
                // `try_wait` also reaps an exited child.
                let exited = match &mut self.process {
                    Some(child) => !matches!(child.try_wait(), Ok(None)),
                    None => true,
                };
                if exited {
                    return Err(WaitReadyError::ProcessDied);
                }

                match Self::check_api_health_with_status(app).await {
                    HealthStatus::Healthy => return Ok(()),
                    HealthStatus::AuthRequired => {
                        return Err(WaitReadyError::RcAuthFailed);
                    }
                    HealthStatus::Unreachable => {
                        // Normal during startup — the rcd hasn't bound the
                        // port yet. Keep polling.
                        tokio::time::sleep(poll).await;
                        poll = next_ready_poll(poll);
                    }
                }
            }
        };

        match tokio::time::timeout(timeout, check_future).await {
            Ok(inner) => {
                debug!("API readiness probe finished: {inner:?}");
                inner
            }
            Err(_) => {
                debug!("API health check timed out after {timeout_secs}s");
                Err(WaitReadyError::Timeout)
            }
        }
    }
}

/// Why [`RcApiEngine::wait_until_ready`] gave up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WaitReadyError {
    RcAuthFailed,
    ProcessDied,
    Timeout,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ready_polling_backs_off_to_its_ceiling() {
        let mut poll = API_READY_POLL_START;
        let mut seen = vec![poll];
        for _ in 0..6 {
            poll = next_ready_poll(poll);
            seen.push(poll);
        }
        assert_eq!(
            seen,
            [25, 50, 100, 200, 400, 500, 500].map(Duration::from_millis)
        );
    }
}
