//! Protects a server without a password from DNS rebinding: a web page whose own domain is pointed
//! at this machine shares its origin with the server, so the browser lets it use the API.
use axum::{
    extract::{Request, State},
    http::{StatusCode, header::HOST},
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::{net::Ipv4Addr, sync::Arc};

/// Endings of names that only a local network gives out, so no web page can have one.
const LOCAL_SUFFIXES: &[&str] = &[".localhost", ".local", ".lan", ".internal", ".home.arpa"];

/// The name in a `Host` header that a web page could have pointed here. Such a page has to name
/// the server's port, while a reverse proxy on the usual ports passes the name alone.
fn public_name(host: &str) -> Option<&str> {
    let (name, _port) = host.rsplit_once(':')?;
    let local = !name.contains('.')
        || name.starts_with('[')
        || name.parse::<Ipv4Addr>().is_ok()
        || LOCAL_SUFFIXES.iter().any(|suffix| name.ends_with(suffix));
    (!local).then_some(name)
}

pub(super) async fn host_middleware(
    State(allowed): State<Arc<[String]>>,
    request: Request,
    next: Next,
) -> Response {
    let refused = request
        .headers()
        .get(HOST)
        .and_then(|host| host.to_str().ok())
        .and_then(public_name)
        .filter(|name| !allowed.iter().any(|host| host.eq_ignore_ascii_case(name)));
    let Some(name) = refused else {
        return next.run(request).await;
    };
    log::warn!("Refused a request for the unknown host name '{name}'");
    (
        StatusCode::FORBIDDEN,
        "This server has no password and does not know this host name. Set RCLONE_MANAGER_USER \
         and RCLONE_MANAGER_PASS, or add the name to RCLONE_MANAGER_ALLOWED_HOSTS.",
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_names_a_web_page_can_have_are_public() {
        for host in ["evil.example:8080", "127.0.0.1.evil.example:8080"] {
            assert!(public_name(host).is_some(), "{host}");
        }
        for host in [
            "127.0.0.1:8080",
            "192.168.1.5:8080",
            "[::1]:8080",
            "[::ffff:127.0.0.1]:8080",
            "[::1]",
            "localhost:8080",
            "nas:8080",
            "nas.local:8080",
            "nas.home.arpa:8080",
            "rclone.example.com",
            "",
        ] {
            assert_eq!(public_name(host), None, "{host}");
        }
    }
}
