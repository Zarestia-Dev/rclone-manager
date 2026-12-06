//! Catches the provider's redirect on the machine the browser runs on.
//!
//! The provider sends the browser to rclone's sign-in server (`http://127.0.0.1:53682/?code=…`),
//! an address only the machine rclone runs on answers. With a rclone on another machine the
//! browser finds nothing there, so the app listens on that address itself, hands the result to
//! rclone like a pasted address ([`submit_oauth_callback_to`]) and answers the browser with the
//! page rclone would have shown.

use std::net::Ipv4Addr;
use std::time::Duration;

use log::{info, warn};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::system::submit_oauth_callback_to;
use crate::rclone::backend::RcloneTransport;

/// The page rclone shows after a sign-in (see `add_oauth_template`).
const TEMPLATE: &str = include_str!("../../../resources/oauth-template.html");
const READ_TIMEOUT: Duration = Duration::from_secs(5);

/// Answers the browser's requests on the port of `auth_url` (rclone's sign-in server) until the
/// task is aborted. Where the port is taken, rclone's own server may be on this machine already
/// and answers itself.
pub(super) async fn catch_redirect(
    transport: std::sync::Arc<dyn RcloneTransport>,
    auth_url: String,
) {
    let Some(port) = url::Url::parse(&auth_url)
        .ok()
        .and_then(|url| url.port_or_known_default())
    else {
        return;
    };
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
        Ok(listener) => listener,
        Err(error) => {
            warn!("Cannot listen for the sign-in redirect on port {port}: {error}");
            return;
        }
    };
    info!("Listening for the sign-in redirect on port {port}");
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                // A browser keeps idle connections open, which must not hold up the real request.
                let transport = transport.clone();
                crate::utils::spawn(async move {
                    answer(stream, transport.as_ref()).await;
                });
            }
            Err(error) => {
                warn!("Sign-in redirect listener stopped: {error}");
                return;
            }
        }
    }
}

async fn answer(mut stream: TcpStream, transport: &dyn RcloneTransport) {
    let Some(target) = read_target(&mut stream).await else {
        return;
    };
    let query = target.split_once('?').map_or("", |(_, query)| query);
    let first = |name: &str| {
        url::form_urlencoded::parse(query.as_bytes())
            .find_map(|(key, value)| (key == name && !value.is_empty()).then(|| value.into_owned()))
    };
    let provider_error = first("error");
    if first("code").is_none() && provider_error.is_none() {
        // The browser's other requests, such as the icon.
        respond(&mut stream, "404 Not Found", "Not found").await;
        return;
    }
    let (ok, name, description) = match (
        provider_error,
        submit_oauth_callback_to(transport, query).await,
    ) {
        (Some(error), _) => (false, error, first("error_description").unwrap_or_default()),
        (None, Ok(())) => (true, String::new(), String::new()),
        (None, Err(_)) => (
            false,
            "Sign-in failed".to_owned(),
            "This result is not for the sign-in RClone Manager is waiting for, or rclone has \
             finished it already. Start the sign-in again from the app."
                .to_owned(),
        ),
    };
    let fields = [
        ("OK", if ok { "true" } else { "" }),
        ("Name", &name),
        ("Description", &description),
    ];
    let status = if ok { "200 OK" } else { "400 Bad Request" };
    respond(&mut stream, status, &render(TEMPLATE, &fields)).await;
}

/// The request target of a `GET` (`/?code=…`); `None` for anything else or a silent connection.
async fn read_target(stream: &mut TcpStream) -> Option<String> {
    let mut request = Vec::new();
    let mut buffer = [0u8; 1024];
    while !request.windows(4).any(|end| end == b"\r\n\r\n") {
        let read = tokio::time::timeout(READ_TIMEOUT, stream.read(&mut buffer))
            .await
            .ok()?
            .ok()?;
        if read == 0 {
            return None;
        }
        request.extend_from_slice(&buffer[..read]);
    }
    let line = std::str::from_utf8(&request).ok()?.lines().next()?;
    let mut parts = line.split(' ');
    if parts.next()? != "GET" {
        return None;
    }
    parts.next().map(str::to_owned)
}

async fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// Fills in the part of Go's template syntax the page uses: `{{ .Field }}` (escaped) and
/// `{{ if .Field }}…{{ else }}…{{ end }}`, where a field is true when it is not empty.
fn render(template: &str, fields: &[(&str, &str)]) -> String {
    let value = |name: &str| {
        fields
            .iter()
            .find(|(key, _)| *key == name)
            .map_or("", |(_, value)| *value)
    };
    let mut out = String::with_capacity(template.len());
    // For each open `if`: whether its condition holds, and whether it is past its `else`.
    let mut open: Vec<(bool, bool)> = Vec::new();
    let showing = |open: &[(bool, bool)]| open.iter().all(|(holds, in_else)| holds != in_else);
    let mut rest = template;
    while let Some((text, tail)) = rest.split_once("{{")
        && let Some((action, after)) = tail.split_once("}}")
    {
        if showing(&open) {
            out.push_str(text);
        }
        rest = after;
        let action = action.trim();
        if let Some(field) = action.strip_prefix("if .") {
            open.push((!value(field).is_empty(), false));
        } else if action == "else" {
            if let Some(branch) = open.last_mut() {
                branch.1 = true;
            }
        } else if action == "end" {
            open.pop();
        } else if let Some(field) = action.strip_prefix('.')
            && showing(&open)
        {
            out.push_str(&escape(value(field)));
        }
    }
    if showing(&open) {
        out.push_str(rest);
    }
    out
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

#[cfg(all(test, not(feature = "librclone")))]
mod tests {
    use super::*;
    use crate::rclone::backend::{BackendError, TransportKind};
    use crate::rclone::endpoints::{config, operations};
    use parking_lot::Mutex;
    use serde_json::{Value, json};
    use std::sync::Arc;

    /// A rclone that waits for a sign-in on `auth_url` and records the addresses it is given.
    struct Waiting {
        auth_url: String,
        fetched: Mutex<Vec<String>>,
    }

    #[async_trait::async_trait]
    impl RcloneTransport for Waiting {
        async fn kind(&self) -> TransportKind {
            TransportKind::HttpDaemon
        }

        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&Value>,
        ) -> Result<Value, BackendError> {
            if endpoint == config::OAUTHSTATUS {
                return Ok(json!({ "running": true, "authUrl": self.auth_url }));
            }
            assert_eq!(endpoint, operations::COPYURL);
            self.fetched
                .lock()
                .push(payload.unwrap()["url"].as_str().unwrap().to_owned());
            Ok(json!({}))
        }

        async fn read_file(
            &self,
            _remote: &str,
            _path: &str,
            _range: Option<(u64, Option<u64>)>,
        ) -> Result<Box<dyn tokio::io::AsyncRead + Unpin + Send>, BackendError> {
            panic!("the redirect catcher reads no files")
        }
    }

    async fn free_port() -> u16 {
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    }

    /// Starts a catcher in front of a waiting rclone; returns its port and the rclone.
    async fn catcher() -> (u16, Arc<Waiting>, tokio::task::JoinHandle<()>) {
        let port = free_port().await;
        let rclone = Arc::new(Waiting {
            auth_url: format!("http://127.0.0.1:{port}/auth?state=abc"),
            fetched: Mutex::default(),
        });
        let task = tokio::spawn(catch_redirect(rclone.clone(), rclone.auth_url.clone()));
        for _ in 0..50 {
            if TcpStream::connect((Ipv4Addr::LOCALHOST, port))
                .await
                .is_ok()
            {
                return (port, rclone, task);
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("the catcher did not start");
    }

    async fn get(port: u16, target: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        stream
            .write_all(format!("GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").as_bytes())
            .await
            .unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).await.unwrap();
        response
    }

    #[tokio::test]
    async fn a_valid_redirect_reaches_rclone_and_gets_the_success_page() {
        let (port, rclone, task) = catcher().await;
        let response = get(port, "/?code=4%2F0A&state=abc&scope=x").await;
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.contains("Authorization Successful"));
        assert!(!response.contains("{{"));
        assert_eq!(
            *rclone.fetched.lock(),
            [format!(
                "http://127.0.0.1:{port}/?code=4%2F0A&state=abc&scope=x"
            )]
        );
        task.abort();
    }

    #[tokio::test]
    async fn another_sign_in_is_refused_and_the_next_redirect_still_works() {
        let (port, rclone, task) = catcher().await;
        let response = get(port, "/?code=1&state=other").await;
        assert!(response.starts_with("HTTP/1.1 400"), "{response}");
        assert!(response.contains("Sign-in failed"));
        assert!(rclone.fetched.lock().is_empty());
        let response = get(port, "/?code=1&state=abc").await;
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        task.abort();
    }

    #[tokio::test]
    async fn a_provider_error_is_shown_escaped() {
        let (port, _rclone, task) = catcher().await;
        let response = get(
            port,
            "/?error=access_denied&error_description=%3Cb%3Eno%3C%2Fb%3E&state=abc",
        )
        .await;
        assert!(response.starts_with("HTTP/1.1 400"), "{response}");
        assert!(response.contains("access_denied"));
        assert!(response.contains("&lt;b&gt;no&lt;/b&gt;"));
        assert!(!response.contains("<b>no"));
        task.abort();
    }

    #[tokio::test]
    async fn other_requests_get_a_404_and_an_idle_connection_blocks_nothing() {
        let (port, rclone, task) = catcher().await;
        let _idle = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        assert!(get(port, "/favicon.ico").await.starts_with("HTTP/1.1 404"));
        assert!(get(port, "/?state=abc").await.starts_with("HTTP/1.1 404"));
        assert!(rclone.fetched.lock().is_empty());
        task.abort();
    }

    #[tokio::test]
    async fn a_taken_port_ends_the_catcher() {
        let held = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = held.local_addr().unwrap().port();
        let rclone = Arc::new(Waiting {
            auth_url: format!("http://127.0.0.1:{port}/auth?state=abc"),
            fetched: Mutex::default(),
        });
        tokio::time::timeout(
            Duration::from_secs(2),
            catch_redirect(rclone.clone(), rclone.auth_url.clone()),
        )
        .await
        .expect("the catcher gives up when the port is taken");
    }

    #[test]
    fn the_template_renders_both_pages() {
        let success = render(TEMPLATE, &[("OK", "true")]);
        assert!(success.contains("Authorization Successful"));
        assert!(success.contains("<title>Success! - RClone Manager</title>"));
        assert!(!success.contains("Error:"));
        let failure = render(
            TEMPLATE,
            &[("Name", "denied"), ("Description", "a & b"), ("Code", "")],
        );
        assert!(failure.contains("<title>Failure! - RClone Manager</title>"));
        assert!(failure.contains("Error: denied"));
        assert!(failure.contains("a &amp; b"));
        assert!(!failure.contains("Code:"));
        assert!(!failure.contains("Authorization Successful"));
        for page in [success, failure] {
            assert!(!page.contains("{{") && !page.contains("}}"));
        }
    }

    #[test]
    fn nested_conditions_and_unknown_fields_render_as_go_would() {
        let template = "{{ if .A }}a{{ if .B }}b{{ else }}c{{ end }}{{ else }}d{{ end }}|{{ .X }}";
        assert_eq!(render(template, &[("A", "1"), ("B", "1")]), "ab|");
        assert_eq!(render(template, &[("A", "1")]), "ac|");
        assert_eq!(render(template, &[("B", "1")]), "d|");
        assert_eq!(
            render("{{ .X }}<", &[("X", "<&>\"'")]),
            "&lt;&amp;&gt;&quot;&#39;<"
        );
    }
}
