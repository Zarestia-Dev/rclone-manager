pub mod email;
pub mod mqtt;
pub mod script;
pub mod telegram;
pub mod webhook;
pub mod whatsapp;

use std::time::Duration;

#[derive(Clone)]
pub struct DispatchContext {
    pub client: reqwest::Client,
    pub insecure_client: reqwest::Client,
}

impl Default for DispatchContext {
    fn default() -> Self {
        Self::new()
    }
}

impl DispatchContext {
    pub fn new() -> Self {
        let client = crate::utils::http_client::client_builder()
            .build()
            .unwrap_or_default();

        let insecure_client = crate::utils::http_client::client_builder()
            .danger_accept_invalid_certs(true)
            .build()
            .unwrap_or_default();

        Self {
            client,
            insecure_client,
        }
    }
}

/// Runs an operation, each attempt for at most `timeout_secs`, and retries it with a linear
/// backoff.
pub async fn run_with_retry<F, Fut>(
    name: &str,
    retry_count: u8,
    timeout_secs: u64,
    mut operation: F,
) -> Result<(), String>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let max_attempts = retry_count.saturating_add(1);
    let timeout = Duration::from_secs(timeout_secs.max(1));
    let mut attempt = 0u8;

    loop {
        attempt += 1;
        let result = tokio::time::timeout(timeout, operation())
            .await
            .unwrap_or_else(|_| {
                Err(crate::localized_error!(
                    "backendErrors.alerts.timedOut",
                    "seconds" => timeout.as_secs()
                ))
            });
        match result {
            Ok(()) => return Ok(()),
            Err(e) => {
                if attempt >= max_attempts {
                    return Err(e);
                }
                log::warn!("{name} failed: {e} — retrying ({attempt}/{max_attempts})");
                tokio::time::sleep(Duration::from_secs(u64::from(attempt))).await;
            }
        }
    }
}

/// Sends the HTTP request `build` makes until it is answered with success, retrying failures.
async fn send_with_retry(
    name: &str,
    retry_count: u8,
    timeout_secs: u64,
    build: impl Fn() -> reqwest::RequestBuilder,
) -> Result<(), String> {
    run_with_retry(name, retry_count, timeout_secs, || {
        let request = build();
        async move {
            let response = request.send().await.map_err(|e| send_failed(describe(e)))?;
            let status = response.status();
            if status.is_success() {
                return Ok(());
            }
            Err(send_failed(format!(
                "HTTP {}: {}",
                status.as_u16(),
                response.text().await.unwrap_or_default()
            )))
        }
    })
    .await
}

/// The service or its library gave `error`; only the words around it are ours.
fn send_failed(error: impl std::fmt::Display) -> String {
    crate::localized_error!("backendErrors.alerts.sendFailed", "error" => error)
}

/// A request error with its causes but without the URL: that holds the bot token, API key or
/// webhook secret, and the text goes to the log and the alert history.
fn describe(error: reqwest::Error) -> String {
    let error = error.without_url();
    let mut text = error.to_string();
    let mut cause = std::error::Error::source(&error);
    while let Some(error) = cause {
        text.push_str(&format!(": {error}"));
        cause = error.source();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_failed_request_names_its_cause_but_not_the_secret_url() {
        // A port that was just free: nothing answers there.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .unwrap()
            .port();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let error = send_with_retry("Test", 0, 5, || {
            client
                .post(format!("http://127.0.0.1:{port}/botTOKEN/sendMessage"))
                .query(&[("apikey", "KEY")])
        })
        .await
        .unwrap_err();
        assert!(
            !error.contains("TOKEN") && !error.contains("KEY"),
            "{error}"
        );
        assert!(error.contains("Connect"), "{error}");
    }

    #[tokio::test]
    async fn a_receiver_that_never_answers_is_left_after_the_timeout_of_the_action() {
        // Accepts the connection, reads nothing and says nothing.
        let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", silent.local_addr().unwrap());
        let client = DispatchContext::new().client;
        let started = std::time::Instant::now();
        let error = send_with_retry("Test", 0, 1, || client.get(&url))
            .await
            .unwrap_err();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&error).unwrap(),
            serde_json::json!({ "key": "backendErrors.alerts.timedOut", "params": { "seconds": "1" } })
        );
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
