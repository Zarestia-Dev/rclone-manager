use std::sync::atomic::Ordering;
use std::time::Duration;

use crate::context::AppHandle;
use log::{debug, error, warn};
use serde_json::json;
use tokio::time;

use crate::rclone::endpoints::core;
use crate::rclone::endpoints::job;
use crate::rclone::endpoints::serve;
use crate::rclone::queries::parse_serves_response;
use crate::rclone::{
    backend::{BackendError, BackendManager, routing_transport::RoutingTransport, types::Backend},
    engine::lifecycle::{get_engine_status, start_engine_if_not_running},
};
use crate::utils::app::notification::{EngineStage, NotificationEvent, notify};
use crate::utils::types::events::SYSTEM_STATUS;
use crate::utils::types::monitoring::{SystemStatus, SystemStatusPayload};
use crate::utils::types::state::{EngineState, RcloneState};

/// Initial ticks at 1s after the engine becomes healthy, so the UI gets
/// fresh data quickly when the user opens the window or after a job starts.
const BURST_TICK_COUNT: u32 = 5;
/// Poller tick when the UI is visible and no jobs are running.
const POLL_VISIBLE_IDLE: Duration = Duration::from_secs(5);
/// Poller tick when the UI is hidden (window minimized), whether or not jobs are running.
const POLL_HIDDEN: Duration = Duration::from_secs(10);
/// Poller tick when jobs are running or we're in burst mode.
const POLL_ACTIVE: Duration = Duration::from_secs(1);
/// Wait before the second restart attempt of an engine that stays down. It doubles up to
/// the maximum, so a missing binary or an unreachable remote is not retried every tick.
const RESTART_BACKOFF_START: Duration = Duration::from_secs(2);
/// Failed polls in a row before the engine counts as lost. One slow answer, such as while
/// the mounts of the startup load, must not restart it: a restart ends its mounts and jobs.
const FAILED_POLLS_BEFORE_RESTART: u32 = 3;
const RESTART_BACKOFF_MAX: Duration = Duration::from_secs(30);

fn next_restart_delay(current: Duration) -> Duration {
    if current.is_zero() {
        RESTART_BACKOFF_START
    } else {
        (current * 2).min(RESTART_BACKOFF_MAX)
    }
}

/// Spaces out the poller's restart attempts. The first attempt of an outage is immediate.
#[derive(Default)]
struct RestartBackoff {
    delay: Duration,
    next_attempt: Option<time::Instant>,
}

impl RestartBackoff {
    fn is_due(&self, now: time::Instant) -> bool {
        self.next_attempt.is_none_or(|next| now >= next)
    }

    fn record_attempt(&mut self, now: time::Instant) {
        self.delay = next_restart_delay(self.delay);
        self.next_attempt = Some(now + self.delay);
    }

    fn reset(&mut self) {
        *self = Self::default();
    }
}

pub async fn get_system_status_snapshot(
    app_handle: AppHandle,
) -> Result<SystemStatusPayload, String> {
    let status = get_engine_status(&app_handle).await;
    if status.should_skip_poll() {
        return Ok(SystemStatusPayload::inactive());
    }

    let backend = app_handle.state::<BackendManager>().get_active().await;
    let result = perform_batch_poll(&app_handle, &backend).await;
    if app_handle.state::<BackendManager>().get_active_name().await != backend.name {
        return Ok(SystemStatusPayload::inactive());
    }
    match result {
        Ok(payload) => Ok(payload),
        Err(e) => {
            warn!("Failed to fetch system status snapshot: {e}");
            Ok(SystemStatusPayload::error())
        }
    }
}

pub fn set_poller_visibility(app_handle: AppHandle, visible: bool) -> Result<(), String> {
    app_handle
        .state::<RcloneState>()
        .poller_visible
        .store(visible, Ordering::Relaxed);
    Ok(())
}

pub fn start_system_poller(app_handle: AppHandle) {
    if app_handle
        .state::<RcloneState>()
        .poller_running
        .swap(true, Ordering::AcqRel)
    {
        debug!("System poller already running");
        return;
    }

    crate::utils::spawn(async move {
        debug!("Starting unified system poller");
        let mut burst_ticks = BURST_TICK_COUNT;
        let mut prev_visible = true;
        let mut has_active_jobs = false;
        let mut restart_backoff = RestartBackoff::default();
        let mut inactive_reported = false;
        // Set when the engine was lost, cleared by the next good poll: one report per outage.
        let mut engine_lost_reported = false;
        let mut failed_polls = 0;

        loop {
            time::sleep(POLL_ACTIVE).await;

            let state = app_handle.state::<RcloneState>();
            if !state.poller_running.load(Ordering::Acquire) {
                debug!("Stopping system poller");
                break;
            }
            if state.is_shutting_down() {
                break;
            }

            let status = get_engine_status(&app_handle).await;
            if status.should_skip_poll() {
                burst_ticks = BURST_TICK_COUNT;
                if !status.running {
                    // Report the outage once; the start attempts announce their own results.
                    if !inactive_reported {
                        inactive_reported = true;
                        crate::services::bridge::emit(
                            SYSTEM_STATUS,
                            SystemStatusPayload::inactive(),
                        );
                        if status.auth_failed {
                            crate::rclone::engine::lifecycle::emit_current_phase_status(
                                &app_handle,
                            )
                            .await;
                        }
                    }
                    if !status.auth_failed
                        && !status.updating
                        && !status.should_exit
                        && restart_backoff.is_due(time::Instant::now())
                    {
                        restart_backoff.record_attempt(time::Instant::now());
                        start_engine_if_not_running(&app_handle).await;
                    }
                }
                continue;
            }
            inactive_reported = false;
            restart_backoff.reset();

            if app_handle
                .state::<RcloneState>()
                .initial_startup
                .load(Ordering::Acquire)
            {
                debug!("Skipping poll during initial startup");
                continue;
            }

            let is_visible = app_handle
                .state::<RcloneState>()
                .poller_visible
                .load(Ordering::Relaxed);
            if is_visible && !prev_visible {
                debug!("Visibility restored, triggering burst mode");
                burst_ticks = BURST_TICK_COUNT;
            }
            prev_visible = is_visible;

            let backend = app_handle.state::<BackendManager>().get_active().await;
            let result = perform_batch_poll(&app_handle, &backend).await;
            let manager = app_handle.state::<BackendManager>();
            let selection_guard = manager.switch_lock.lock().await;
            if manager.get_active_name().await != backend.name {
                burst_ticks = BURST_TICK_COUNT;
                continue;
            }
            let mut restart = false;
            match result {
                Ok(payload) => {
                    engine_lost_reported = false;
                    failed_polls = 0;
                    has_active_jobs = payload.has_active_jobs;
                    if burst_ticks > 0 {
                        burst_ticks = burst_ticks.saturating_sub(1);
                    }
                    crate::services::bridge::emit(SYSTEM_STATUS, payload);
                }
                Err(batch_err) => {
                    if is_auth_error(&batch_err) {
                        error!("Poller batch failed with auth error (not restarting): {batch_err}");
                        mark_engine_auth_failed(&app_handle, batch_err.to_string()).await;
                    } else if failed_polls + 1 < FAILED_POLLS_BEFORE_RESTART {
                        failed_polls += 1;
                        warn!("Poller batch failed ({failed_polls} in a row): {batch_err}");
                    } else {
                        failed_polls = 0;
                        error!("Poller batch failed, restarting engine: {batch_err}");
                        // An engine stopped on purpose (an update, the shutdown) is no longer
                        // running by now.
                        if !engine_lost_reported
                            && get_engine_status(&app_handle).await.running
                            && !app_handle.state::<RcloneState>().is_shutting_down()
                        {
                            engine_lost_reported = true;
                            notify(
                                &app_handle,
                                NotificationEvent::Engine(EngineStage::ConnectionFailed {
                                    error: batch_err.to_string(),
                                }),
                            );
                        }
                        crate::rclone::engine::lifecycle::mark_engine_dead(&app_handle).await;
                        restart_backoff.record_attempt(time::Instant::now());
                        restart = true;
                    }
                    burst_ticks = BURST_TICK_COUNT;
                    crate::services::bridge::emit(SYSTEM_STATUS, SystemStatusPayload::error());
                }
            }
            drop(selection_guard);
            // A start can take seconds; a backend switch meanwhile must not wait for it.
            if restart {
                start_engine_if_not_running(&app_handle).await;
            }

            if let Some(delay) = idle_delay(is_visible, burst_ticks, has_active_jobs) {
                time::sleep(delay).await;
            }
        }

        app_handle
            .state::<RcloneState>()
            .poller_running
            .store(false, Ordering::Release);
    });
}

/// Extra wait on top of [`POLL_ACTIVE`]. The stats only feed views that are on screen, so a
/// hidden UI is polled slowly even while jobs run; on Android that is the app in the
/// background, where a poll every second (with its stop-the-world `core/memstats`) would keep
/// the CPU busy for the whole transfer.
fn idle_delay(is_visible: bool, burst_ticks: u32, has_active_jobs: bool) -> Option<Duration> {
    if !is_visible {
        Some(POLL_HIDDEN)
    } else if burst_ticks == 0 && !has_active_jobs {
        Some(POLL_VISIBLE_IDLE)
    } else {
        None
    }
}

fn is_auth_error(err: &BackendError) -> bool {
    matches!(err.status_code(), Some(401 | 403))
}

async fn mark_engine_auth_failed(app: &AppHandle, raw_error: String) {
    let state = app.state::<EngineState>();
    let mut engine = state.lock().await;
    engine.mark_auth_failed(raw_error);
    drop(engine);
    crate::rclone::engine::lifecycle::emit_block_status_for_phase(app).await;
}

fn get_batch_result<'a>(
    result_obj: &'a serde_json::Value,
    endpoint_name: &str,
) -> Option<&'a serde_json::Value> {
    if result_obj.is_null() {
        debug!("Batch result for {endpoint_name} is null");
        return None;
    }

    if let Some(error) = result_obj.get("error") {
        let error_str = error.as_str().unwrap_or("");
        if !error_str.is_empty() {
            debug!("Batch result for {endpoint_name} has error: {error_str}");
            return None;
        }
    }

    Some(result_obj)
}

async fn perform_batch_poll(
    app: &AppHandle,
    backend: &Backend,
) -> Result<SystemStatusPayload, BackendError> {
    let backend_manager = app.state::<BackendManager>();
    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let cache = backend_manager.remote_cache_for(&backend.name);

    // The mounts of the phone's own engine are the documents provider's, which the app keeps
    // itself: rclone lists none of them, and its empty list would remove them from the cache.
    // A remote engine's mounts are rclone's, on Android too.
    let lists_mounts = !(cfg!(target_os = "android") && backend.is_local);
    let mut inputs = vec![
        json!({ "_path": core::STATS }),
        json!({ "_path": core::MEMSTATS }),
        json!({ "_path": serve::LIST }),
    ];
    if lists_mounts {
        inputs.push(json!({ "_path": crate::rclone::endpoints::mount::LISTMOUNTS }));
    }
    // The jobs rclone runs, to follow the ones this app did not start in this session.
    inputs.push(json!({ "_path": job::LIST }));
    let min_results = inputs.len();
    let batch_payload = json!({ "inputs": inputs });

    let response = transport.rpc(job::BATCH, Some(&batch_payload)).await?;

    if let Some(error) = response.get("error") {
        return Err(BackendError::Other(
            error.as_str().unwrap_or("Unknown batch error").to_string(),
        ));
    }

    let results = response["results"].as_array().ok_or_else(|| {
        BackendError::Other("Invalid batch response: missing results array".to_string())
    })?;

    if results.len() < min_results {
        return Err(BackendError::Other(
            "Invalid batch response: insufficient results".to_string(),
        ));
    }

    let stats = get_batch_result(&results[0], "stats")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let memory = get_batch_result(&results[1], "memstats")
        .cloned()
        .unwrap_or(serde_json::Value::Null);

    let job_list = get_batch_result(&results[min_results - 1], "job list");
    if let Some(run) = job_list.and_then(|list| list["executeId"].as_str()) {
        cache.attach_run(app, backend, run).await;
    }

    if let Some(serve_result) = get_batch_result(&results[2], "serves") {
        update_serve_cache(app, backend, &cache, serve_result).await;
    }

    if lists_mounts && let Some(mount_result) = get_batch_result(&results[3], "mounts") {
        update_mount_cache(app, backend, &cache, mount_result).await;
    }

    if let Some(running) = job_list.and_then(|list| list["runningIds"].as_array()) {
        let running: Vec<u64> = running
            .iter()
            .filter_map(serde_json::Value::as_u64)
            .collect();
        crate::rclone::commands::job::adopt_unknown_jobs(app, backend, &running).await;
    }

    let runtime = backend_manager.get_runtime_info(&backend.name).await;

    Ok(SystemStatusPayload {
        rclone_info: runtime.as_ref().and_then(|r| r.core_version.clone()),
        pid: runtime.as_ref().and_then(|r| r.pid),
        stats,
        memory,
        status: SystemStatus::Active,
        has_active_jobs: backend_manager
            .job_cache_for(&backend.name)
            .active_job_count()
            .await
            > 0,
    })
}

async fn update_mount_cache(
    app: &AppHandle,
    backend: &Backend,
    cache: &crate::utils::types::remotes::RemoteCache,
    result: &serde_json::Value,
) {
    let mounts: Vec<crate::utils::types::remotes::MountedRemote> = result["mountPoints"]
        .as_array()
        .map_or_else(Vec::new, |arr| {
            arr.iter()
                .filter_map(crate::utils::types::remotes::MountedRemote::from_listmounts_entry)
                .collect()
        });

    cache.update_mounts_from_engine(app, backend, mounts).await;
}

async fn update_serve_cache(
    app: &AppHandle,
    backend: &Backend,
    cache: &crate::utils::types::remotes::RemoteCache,
    result: &serde_json::Value,
) {
    let serves = parse_serves_response(result);
    cache.update_serves_from_engine(app, backend, serves).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restart_delays_double_up_to_their_ceiling() {
        let mut delay = Duration::ZERO;
        let mut seen = Vec::new();
        for _ in 0..7 {
            delay = next_restart_delay(delay);
            seen.push(delay);
        }
        assert_eq!(seen, [2, 4, 8, 16, 30, 30, 30].map(Duration::from_secs));
    }

    #[test]
    fn the_first_restart_is_immediate_and_later_ones_wait() {
        let start = time::Instant::now();
        let mut backoff = RestartBackoff::default();
        assert!(backoff.is_due(start));

        backoff.record_attempt(start);
        assert!(!backoff.is_due(start + Duration::from_secs(1)));
        assert!(backoff.is_due(start + RESTART_BACKOFF_START));

        backoff.record_attempt(start + RESTART_BACKOFF_START);
        assert!(!backoff.is_due(start + RESTART_BACKOFF_START + Duration::from_secs(3)));

        backoff.reset();
        assert!(backoff.is_due(start));
    }

    #[test]
    fn hidden_ui_is_polled_slowly_even_with_running_jobs() {
        assert_eq!(idle_delay(false, 0, true), Some(POLL_HIDDEN));
        assert_eq!(
            idle_delay(false, BURST_TICK_COUNT, false),
            Some(POLL_HIDDEN)
        );
    }

    #[test]
    fn visible_ui_is_polled_every_second_while_busy() {
        assert_eq!(idle_delay(true, 0, true), None);
        assert_eq!(idle_delay(true, 3, false), None);
        assert_eq!(idle_delay(true, 0, false), Some(POLL_VISIBLE_IDLE));
    }

    #[test]
    fn auth_errors_use_status_instead_of_message() {
        for status in [401, 403] {
            assert!(is_auth_error(&BackendError::Rpc {
                endpoint: job::BATCH.into(),
                status,
                message: "arbitrary upstream message".into(),
            }));
        }
        assert!(!is_auth_error(&BackendError::Rpc {
            endpoint: job::BATCH.into(),
            status: 500,
            message: "upstream mentioned HTTP 401 and HTTP 403".into(),
        }));
        assert!(!is_auth_error(&BackendError::Other("HTTP 401".into())));
        assert!(!is_auth_error(&BackendError::NotConnected(
            "HTTP 403".into()
        )));
    }
}
