//! HTTP options shared by the standalone server and native tray host.
use clap::{Args, Parser};
use rclone_manager_core::services::cli::{GeneralArgs, version_report};
use std::path::PathBuf;

#[derive(Parser, Debug, Clone)]
#[command(
    name = "rclone-manager-server",
    about = "RClone Manager Server - Web UI for Rclone",
    version = version_report(None)
)]
pub(crate) struct CliArgs {
    #[command(flatten)]
    pub general: GeneralArgs,
    #[command(flatten)]
    pub server: HttpArgs,
}
impl CliArgs {
    pub fn validate(&self) -> Result<(), String> {
        self.general.validate()?;
        self.server.validate()
    }
}

/// Headless web server specific arguments
#[derive(Args, Debug, Clone)]
pub struct HttpArgs {
    /// Host address to bind to. Only this computer can connect unless another
    /// address, such as 0.0.0.0, is given
    #[arg(
        short = 'H',
        long,
        env = "RCLONE_MANAGER_HOST",
        default_value = "127.0.0.1"
    )]
    pub host: String,

    /// Port to listen on
    #[arg(short, long, env = "RCLONE_MANAGER_PORT", default_value = "8080")]
    pub port: u16,

    /// Username for Basic Authentication (optional)
    #[arg(short, long, env = "RCLONE_MANAGER_USER")]
    pub user: Option<String>,

    /// Password for Basic Authentication (required if user is set)
    #[arg(long, env = "RCLONE_MANAGER_PASS")]
    pub pass: Option<String>,

    /// Domain names that may open a server without a password under its port,
    /// separated by commas. IP addresses and local names always may
    #[arg(long, env = "RCLONE_MANAGER_ALLOWED_HOSTS", value_delimiter = ',')]
    pub allowed_hosts: Vec<String>,

    /// Path to TLS certificate file (optional)
    #[arg(long, env = "RCLONE_MANAGER_TLS_CERT")]
    pub tls_cert: Option<PathBuf>,

    /// Path to TLS key file (optional)
    #[arg(long, env = "RCLONE_MANAGER_TLS_KEY")]
    pub tls_key: Option<PathBuf>,
}

fn non_empty(value: &Option<String>) -> Option<&str> {
    value.as_deref().filter(|value| !value.is_empty())
}

/// Two settings only make sense together: reject exactly one of them.
fn require_pair(
    first: bool,
    second: bool,
    missing_first: &str,
    missing_second: &str,
) -> Result<(), String> {
    match (first, second) {
        (true, false) => Err(missing_second.into()),
        (false, true) => Err(missing_first.into()),
        _ => Ok(()),
    }
}

impl HttpArgs {
    pub fn validate(&self) -> Result<(), String> {
        // Empty values (e.g. Compose `${UNSET_VAR}`) count as absent.
        require_pair(
            non_empty(&self.user).is_some(),
            non_empty(&self.pass).is_some(),
            "Username is required when password is set (--user or RCLONE_MANAGER_USER)",
            "Password is required when username is set (--pass or RCLONE_MANAGER_PASS)",
        )?;
        require_pair(
            self.tls_cert.is_some(),
            self.tls_key.is_some(),
            "TLS certificate is required when key is set (--tls-cert or RCLONE_MANAGER_TLS_CERT)",
            "TLS key is required when certificate is set (--tls-key or RCLONE_MANAGER_TLS_KEY)",
        )
    }

    /// Browser URL for this listener, using loopback for wildcard bind addresses.
    pub fn web_ui_url(&self, path: &str) -> String {
        format!(
            "{}{path}",
            crate::web::address::browser_origin(&self.host, self.port, self.tls_cert.is_some())
        )
    }

    pub fn auth_credentials(&self) -> Option<(String, String)> {
        match (non_empty(&self.user), non_empty(&self.pass)) {
            (Some(u), Some(p)) => Some((u.to_owned(), p.to_owned())),
            _ => None,
        }
    }

    /// The certificate and key, when HTTPS is configured.
    pub fn tls_paths(&self) -> Option<(&PathBuf, &PathBuf)> {
        self.tls_cert.as_ref().zip(self.tls_key.as_ref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Start menu, start at login and the setup's restart pass no arguments; without
    /// a password the server must not be reachable from the network then.
    #[test]
    fn without_arguments_only_this_computer_can_connect() {
        let args = CliArgs::parse_from(["server"]);
        assert!(crate::web::address::is_loopback_host(&args.server.host));
        assert_eq!(args.server.auth_credentials(), None);
    }

    #[test]
    fn version_prints_the_system_and_stops_before_the_server_starts() {
        for flag in ["--version", "-V"] {
            let shown = CliArgs::try_parse_from(["server", flag]).unwrap_err();
            assert_eq!(shown.kind(), clap::error::ErrorKind::DisplayVersion);
        }
    }

    #[test]
    fn tray_links_use_the_http_configuration_and_preserve_the_route() {
        let mut args = CliArgs::parse_from(["server", "--host", "::", "--port", "8443"]);
        let route = "/nautilus/remote%3A";
        assert_eq!(
            args.server.web_ui_url(route),
            "http://[::1]:8443/nautilus/remote%3A"
        );
        args.server.tls_cert = Some("certificate.pem".into());
        args.server.tls_key = Some("key.pem".into());
        assert_eq!(
            args.server.web_ui_url(route),
            "https://[::1]:8443/nautilus/remote%3A"
        );
    }

    #[test]
    fn test_server_full_args() {
        let args = CliArgs::parse_from([
            "rclone-manager",
            "--host",
            "127.0.0.1",
            "--port",
            "9090",
            "--user",
            "hakan",
            "--pass",
            "secret",
            "--tls-cert",
            "/path/to/cert",
            "--tls-key",
            "/path/to/key",
        ]);
        assert_eq!(args.server.host, "127.0.0.1");
        assert_eq!(args.server.port, 9090);
        assert_eq!(args.server.user, Some("hakan".to_string()));
        assert_eq!(args.server.pass, Some("secret".to_string()));
        assert_eq!(args.server.tls_cert, Some(PathBuf::from("/path/to/cert")));
        assert_eq!(args.server.tls_key, Some(PathBuf::from("/path/to/key")));
        assert!(args.validate().is_ok());
    }

    #[test]
    fn test_validate_server_tls() {
        let args = CliArgs::parse_from(["rclone-manager", "--tls-cert", "/path/to/cert"]);
        assert!(args.validate().is_err());

        let args = CliArgs::parse_from(["rclone-manager", "--tls-key", "/path/to/key"]);
        assert!(args.validate().is_err());

        let args = CliArgs::parse_from([
            "rclone-manager",
            "--tls-cert",
            "/path/to/cert",
            "--tls-key",
            "/path/to/key",
        ]);
        assert!(args.validate().is_ok());
    }

    #[test]
    fn rejects_native_flags_and_invalid_authentication() {
        assert!(CliArgs::try_parse_from(["server", "--tray"]).is_err());
        for flag in ["--user", "--pass"] {
            assert!(
                CliArgs::try_parse_from(["server", flag, "value"])
                    .unwrap()
                    .validate()
                    .is_err()
            );
        }
        let args =
            CliArgs::try_parse_from(["server", "--user", "name", "--pass", "secret"]).unwrap();
        assert!(args.validate().is_ok());
        assert_eq!(
            args.server.auth_credentials(),
            Some(("name".into(), "secret".into()))
        );
    }

    #[test]
    fn tls_paths_need_both_files() {
        let mut args = CliArgs::try_parse_from(["server"]).unwrap();
        assert!(args.server.tls_paths().is_none());
        args.server.tls_cert = Some("certificate.pem".into());
        assert!(args.server.tls_paths().is_none());
        args.server.tls_key = Some("key.pem".into());
        assert!(args.server.tls_paths().is_some());
    }

    #[test]
    fn empty_credentials_count_as_unset() {
        let mut args = CliArgs::try_parse_from(["server"]).unwrap();
        args.server.user = Some(String::new());
        args.server.pass = Some(String::new());
        assert!(args.validate().is_ok());
        assert_eq!(args.server.auth_credentials(), None);

        args.server.user = Some("admin".into());
        assert!(args.validate().is_err());
        assert_eq!(args.server.auth_credentials(), None);
    }
}
