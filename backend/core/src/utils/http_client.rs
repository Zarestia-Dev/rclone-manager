//! The starting point of every HTTP client the app builds.

use std::sync::LazyLock;

/// A client builder that also works where the system has no CA certificates.
///
/// reqwest checks certificates with the system's verifier. On Linux that verifier fails to start
/// when no CA certificates are installed (a minimal container or VM without the
/// `ca-certificates` package), and then `build()` fails for every client, even one that only
/// talks plain HTTP to rclone on `127.0.0.1`. On such a system the bundled Mozilla roots are
/// used instead, so the app starts and its HTTPS requests still work.
pub fn client_builder() -> reqwest::ClientBuilder {
    builder_for(*SYSTEM_ROOTS_AVAILABLE)
}

/// The client for files from the internet. Unlike the RC client it goes through the user's proxy,
/// and a connection that stops sending fails instead of waiting forever.
pub static DOWNLOAD_CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    crate::utils::github_client::detect_stalls(client_builder())
        .build()
        .expect("the download client configuration is static")
});

pub static SYSTEM_ROOTS_AVAILABLE: LazyLock<bool> =
    LazyLock::new(|| match reqwest::Client::builder().build() {
        Ok(_) => true,
        Err(error) => {
            let cause = std::error::Error::source(&error)
                .map_or_else(|| error.to_string(), ToString::to_string);
            log::warn!("System CA certificates are unavailable ({cause}); using bundled roots");
            false
        }
    });

fn builder_for(system_roots: bool) -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder();
    if system_roots {
        builder
    } else {
        builder.tls_certs_only(bundled_roots())
    }
}

fn bundled_roots() -> Vec<reqwest::Certificate> {
    webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .filter_map(|der| reqwest::Certificate::from_der(der).ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_bundled_root_is_usable() {
        assert!(!webpki_root_certs::TLS_SERVER_ROOT_CERTS.is_empty());
        assert_eq!(
            bundled_roots().len(),
            webpki_root_certs::TLS_SERVER_ROOT_CERTS.len()
        );
    }

    #[test]
    fn a_client_builds_with_the_bundled_roots() {
        assert!(
            builder_for(false)
                .no_proxy()
                .danger_accept_invalid_certs(true)
                .build()
                .is_ok()
        );
        assert!(builder_for(false).build().is_ok());
    }
}
