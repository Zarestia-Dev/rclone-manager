use crate::context::AppHandle;
use log::{debug, info};
use serde_json::json;

use crate::rclone::backend::{BackendManager, RcloneTransport};
use crate::rclone::endpoints::config;
use crate::rclone::endpoints::core;
use crate::rclone::endpoints::fscache;
use crate::rclone::endpoints::operations;
use crate::utils::types::events::BANDWIDTH_LIMIT_CHANGED;
use crate::utils::types::events::RCLONE_CONFIG_UNLOCKED;
use crate::utils::types::rclone::BandwidthLimitResponse;
use crate::utils::types::state::RcloneState;

/// Try to auto-unlock config for remote backends with stored password.
/// This is only for remote backends — local backends use `RCLONE_CONFIG_PASS` env var.
pub async fn try_auto_unlock_config(app: &AppHandle) -> Result<(), String> {
    let backend_manager = app.state::<BackendManager>();
    let backend = backend_manager.get_active().await;

    if backend.is_local {
        return Ok(());
    }

    let password = match &backend.config_password {
        Some(p) if !p.is_empty() => p.clone(),
        _ => return Ok(()),
    };

    let payload = json!({ "configPassword": password });
    let transport = crate::rclone::backend::routing_transport::RoutingTransport::for_backend(
        app.clone(),
        backend,
    );

    transport
        .rpc(config::UNLOCK, Some(&payload))
        .await
        .map_err(|e| crate::localized_error!("backendErrors.system.unlockFailed", "error" => e))?;

    crate::services::bridge::emit(RCLONE_CONFIG_UNLOCKED, ());

    info!("Remote config unlocked");
    Ok(())
}

/// Quit the main rclone engine via API (works for both local and remote backends).
///
/// Desktop-only: sends `core/quit` to the rcd daemon. On mobile (librclone),
/// there's no daemon to quit — the engine shuts down via `RcloneFinalize` in
/// the shutdown handler.
#[cfg(not(feature = "librclone"))]
pub async fn quit_rclone_engine(app: AppHandle) -> Result<(), String> {
    info!("Quitting rclone engine");

    // Fire-and-forget: the daemon is about to exit, so we don't care about
    // the response. The HTTP transport will typically return a connection-
    // reset error here because rclone closes the socket mid-response — that's
    // expected and not a real failure.
    let transport = app.state::<RcloneState>().transport.clone();
    match transport.rpc(core::QUIT, None).await {
        Ok(_) => info!("Rclone engine quit request sent"),
        Err(e) => log::error!("Failed to quit rclone engine: {e}"),
    }

    Ok(())
}

/// Cancel an in-progress OAuth flow.
///
/// Sends `config/oauthstop` to the rclone of `backend_name`. Works for both
/// desktop (rcd) and mobile (librclone) — rclone runs the OAuth server
/// in-process and exposes this endpoint to stop it.
pub async fn cancel_oauth(app: AppHandle, backend_name: String) -> Result<(), String> {
    info!("Cancelling in-progress OAuth flow on {backend_name}");
    // The remote's backend may no longer be the active one; a removed backend took its sign-in with it.
    let Some(backend) = app.state::<BackendManager>().get(&backend_name).await else {
        return Ok(());
    };
    let transport = crate::rclone::backend::routing_transport::RoutingTransport::for_backend(
        app.clone(),
        backend,
    );
    match transport.rpc(config::OAUTHSTOP, None).await {
        Ok(_) => Ok(()),
        Err(e) => {
            let err_str = e.to_string();
            if err_str.contains("no oauth authentication is in progress") {
                debug!("OAuth stop called when no OAuth flow was in progress; ignoring");
                Ok(())
            } else {
                Err(format!("Failed to stop OAuth server: {err_str}"))
            }
        }
    }
}

/// Checks a pasted sign-in result against the sign-in rclone is waiting for and returns the
/// address that hands it to rclone's sign-in server.
///
/// `address` is the page the provider sent the browser to (`http://localhost:53682/?code=…&state=…`)
/// or just its query. Only the query is taken from it: the server is the one `auth_url`
/// (`config/oauthstatus`) names. rclone ends the whole sign-in on a result with another state or
/// without a code, so those are refused here.
fn oauth_callback_url(auth_url: &str, address: &str) -> Result<String, String> {
    let invalid = || crate::localized_error!("backendErrors.remote.oauthCallbackInvalid");
    let address = address.trim();
    let query = match url::Url::parse(address) {
        Ok(parsed) => parsed.query().map(str::to_owned),
        Err(_) => Some(address.trim_start_matches('?').to_owned()),
    }
    .filter(|query| !query.is_empty())
    .ok_or_else(invalid)?;
    let mut target = url::Url::parse(auth_url).map_err(|_| invalid())?;
    let waiting_for = target
        .query_pairs()
        .find_map(|(key, value)| (key == "state").then(|| value.into_owned()));
    // rclone reads the first value of each key (`req.Form.Get`), so this does too.
    let first = |name: &str| {
        url::form_urlencoded::parse(query.as_bytes())
            .find_map(|(key, value)| (key == name).then(|| value.into_owned()))
    };
    let state = first("state");
    let answered = first("code").is_some_and(|code| !code.is_empty())
        || first("error").is_some_and(|error| !error.is_empty());
    if !answered || state.is_none() {
        return Err(invalid());
    }
    if state != waiting_for {
        return Err(crate::localized_error!(
            "backendErrors.remote.oauthCallbackOtherAttempt"
        ));
    }
    target.set_path("/");
    target.set_query(Some(&query));
    Ok(target.into())
}

/// Finishes a sign-in with the address the provider sent the browser to. A browser on another
/// device cannot reach rclone's sign-in server, so the person pastes that address and rclone
/// itself fetches it from its own machine (`operations/copyurl` into the memory backend, which
/// keeps nothing but an empty bucket). That works for a local and a remote rclone alike.
pub async fn submit_oauth_callback(app: AppHandle, address: String) -> Result<(), String> {
    let transport = app.state::<RcloneState>().transport.clone();
    submit_oauth_callback_to(transport.as_ref(), &address).await
}

/// [`submit_oauth_callback`] for the rclone behind `transport`, which may not be the active one.
pub(crate) async fn submit_oauth_callback_to(
    transport: &dyn RcloneTransport,
    address: &str,
) -> Result<(), String> {
    let status = transport
        .rpc(config::OAUTHSTATUS, None)
        .await
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))?;
    let not_waiting = || crate::localized_error!("backendErrors.remote.oauthNotWaiting");
    let auth_url = status["authUrl"].as_str().ok_or_else(not_waiting)?;
    let url = oauth_callback_url(auth_url, address)?;
    // The error of a failed fetch names the address, which holds the sign-in code: not passed on.
    let body = json!({ "fs": ":memory:", "remote": "oauth-callback", "url": url });
    transport
        .rpc(operations::COPYURL, Some(&body))
        .await
        .map(|_| ())
        .map_err(|_| not_waiting())
}

pub async fn bandwidth_limit(
    app: AppHandle,
    rate: Option<String>,
) -> Result<BandwidthLimitResponse, String> {
    let payload = rate
        .filter(|s| !s.trim().is_empty())
        .map(|rate_value| json!({ "rate": rate_value }));

    let transport = app.state::<RcloneState>().transport.clone();
    let json = transport
        .rpc(core::BWLIMIT, payload.as_ref())
        .await
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))?;

    let response_data: BandwidthLimitResponse =
        serde_json::from_value(json).map_err(|e| format!("Failed to parse response: {e}"))?;

    debug!("Bandwidth limit set: {response_data:?}");

    crate::services::bridge::emit(BANDWIDTH_LIMIT_CHANGED, response_data.clone());

    Ok(response_data)
}

pub async fn unlock_rclone_config(app: AppHandle, password: String) -> Result<(), String> {
    let payload = json!({ "configPassword": password });
    let transport = app.state::<RcloneState>().transport.clone();

    let _ = transport
        .rpc(config::UNLOCK, Some(&payload))
        .await
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))?;

    crate::services::bridge::emit(RCLONE_CONFIG_UNLOCKED, ());

    Ok(())
}

/// Run the garbage collector.
pub async fn run_garbage_collector(app: AppHandle) -> Result<(), String> {
    info!("Running garbage collector");

    let transport = app.state::<RcloneState>().transport.clone();

    transport
        .rpc(core::GC, Some(&json!({})))
        .await
        .map(|_| ())
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))
}

/// Get the number of entries in the filesystem cache.
pub async fn get_fscache_entries(app: AppHandle) -> Result<usize, String> {
    let transport = app.state::<RcloneState>().transport.clone();

    let json = transport
        .rpc(fscache::ENTRIES, None)
        .await
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))?;

    json.get("entries")
        .and_then(serde_json::Value::as_u64)
        .map(|v| v as usize)
        .ok_or_else(|| "Failed to parse entries count".to_string())
}

/// Clear the filesystem cache.
pub async fn clear_fscache(app: AppHandle) -> Result<(), String> {
    info!("Clearing filesystem cache");

    let transport = app.state::<RcloneState>().transport.clone();

    transport
        .rpc(fscache::CLEAR, None)
        .await
        .map(|_| ())
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))
}

/// Reset stats for a specific group, or all groups if `group` is None.
pub async fn reset_group_stats(app: AppHandle, group: Option<String>) -> Result<(), String> {
    let payload = group.as_ref().map(|g| json!({ "group": g }));
    let transport = app.state::<RcloneState>().transport.clone();

    transport
        .rpc(core::STATS_RESET, payload.as_ref())
        .await
        .map(|_| {
            info!(
                "Stats reset for group: {}",
                group.as_deref().unwrap_or("all")
            );
        })
        .map_err(|e| crate::localized_error!("backendErrors.request.failed", "error" => e))
}

#[cfg(test)]
mod tests {
    use super::oauth_callback_url;

    const AUTH_URL: &str = "http://127.0.0.1:53682/auth?state=abc";

    #[test]
    fn callback_goes_to_the_sign_in_server_with_the_pasted_query() {
        let expected = "http://127.0.0.1:53682/?code=4%2F0A&state=abc";
        for pasted in [
            "http://localhost:53682/?code=4%2F0A&state=abc",
            "  http://localhost:53682/?code=4%2F0A&state=abc\n",
            "localhost:53682/?code=4%2F0A&state=abc",
            "?code=4%2F0A&state=abc",
            "code=4%2F0A&state=abc",
        ] {
            assert_eq!(oauth_callback_url(AUTH_URL, pasted).unwrap(), expected);
        }
    }

    #[test]
    fn callback_never_leaves_the_sign_in_server() {
        assert_eq!(
            oauth_callback_url(AUTH_URL, "https://evil.example/path?code=1&state=abc").unwrap(),
            "http://127.0.0.1:53682/?code=1&state=abc"
        );
    }

    #[test]
    fn callback_for_another_attempt_or_without_an_answer_is_refused() {
        let other = "backendErrors.remote.oauthCallbackOtherAttempt";
        assert_eq!(
            oauth_callback_url(AUTH_URL, "http://localhost:53682/?code=1&state=old").unwrap_err(),
            other
        );
        let invalid = "backendErrors.remote.oauthCallbackInvalid";
        for pasted in [
            "http://localhost:53682/?state=abc",
            "http://localhost:53682/?code=&state=abc",
            "http://localhost:53682/?code=1",
        ] {
            assert_eq!(oauth_callback_url(AUTH_URL, pasted).unwrap_err(), invalid);
        }
    }

    #[test]
    fn repeated_keys_are_read_as_rclone_reads_them() {
        let other = "backendErrors.remote.oauthCallbackOtherAttempt";
        assert_eq!(
            oauth_callback_url(AUTH_URL, "?code=1&state=old&state=abc").unwrap_err(),
            other
        );
        assert_eq!(
            oauth_callback_url(AUTH_URL, "?code=&code=1&state=abc").unwrap_err(),
            "backendErrors.remote.oauthCallbackInvalid"
        );
    }

    #[test]
    fn a_refusal_by_the_provider_is_passed_on_so_rclone_can_report_it() {
        assert_eq!(
            oauth_callback_url(AUTH_URL, "?error=access_denied&state=abc").unwrap(),
            "http://127.0.0.1:53682/?error=access_denied&state=abc"
        );
    }

    #[test]
    fn callback_without_a_query_is_rejected() {
        for pasted in ["", "   ", "http://localhost:53682/", "?"] {
            assert_eq!(
                oauth_callback_url(AUTH_URL, pasted).unwrap_err(),
                "backendErrors.remote.oauthCallbackInvalid"
            );
        }
        assert_eq!(
            oauth_callback_url("not a url", "code=1").unwrap_err(),
            "backendErrors.remote.oauthCallbackInvalid"
        );
    }
}
