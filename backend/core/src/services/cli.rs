//! Shared paths and Send To options. Each executable owns its CLI parser.
use clap::Args;
use std::path::PathBuf;

/// General arguments available in all build modes
#[derive(Args, Debug, Clone)]
pub struct GeneralArgs {
    /// Path to data directory (overrides default/env)
    #[arg(long, env = "RCLONE_MANAGER_DATA_DIR")]
    pub data_dir: Option<PathBuf>,

    /// Path to cache directory (overrides default/env)
    #[arg(long, env = "RCLONE_MANAGER_CACHE_DIR")]
    pub cache_dir: Option<PathBuf>,

    /// Path to logs directory (overrides default/env)
    #[arg(long, env = "RCLONE_MANAGER_LOG_DIR")]
    pub logs_dir: Option<PathBuf>,

    /// Print the data, cache and logs folders in use, then exit
    #[arg(long)]
    pub print_paths: bool,

    /// Send files/folders to a remote destination (file manager integrations)
    #[arg(long)]
    pub send_to_remote: Option<String>,

    /// Destination path on the remote (file manager integrations)
    #[arg(long)]
    pub send_to_path: Option<String>,

    /// Source paths to send (file manager integrations)
    pub send_to_sources: Vec<PathBuf>,
}

/// The text of `--version` and `-V` after the program's name, in the shape of
/// `rclone --version`, so that it can be pasted into a bug report. `webview` is
/// the version of the web view the window runs in, where the build has one.
pub fn version_report(webview: Option<String>) -> String {
    use sysinfo::System;
    let os = [System::name(), System::os_version()]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" ");
    let os = if os.is_empty() {
        std::env::consts::OS.to_owned()
    } else {
        os
    };
    let kernel = System::kernel_version().unwrap_or_else(|| "unknown".to_owned());
    let features = match env!("RCLONE_MANAGER_RUST_FEATURES") {
        "" => "none",
        features => features,
    };
    let mut report = format!(
        "v{}\n- os/version: {os} ({} bit)\n- os/kernel: {kernel} ({})\n- os/type: {}\n- os/arch: {}\n- rust/version: {}\n- rust/target: {}\n- rust/features: {features}",
        env!("CARGO_PKG_VERSION"),
        usize::BITS,
        std::env::consts::ARCH,
        std::env::consts::OS,
        std::env::consts::ARCH,
        env!("RCLONE_MANAGER_RUST_VERSION"),
        env!("RCLONE_MANAGER_RUST_TARGET"),
    );
    if let Some(webview) = webview {
        report.push_str(&format!("\n- webview/version: {webview}"));
    }
    report
}

impl GeneralArgs {
    pub fn validate(&self) -> Result<(), String> {
        // SendTo validation
        if self.send_to_path.is_some() && self.send_to_remote.is_none() {
            return Err("Cannot use --send-to-path without specifying a destination remote via --send-to-remote".into());
        }

        if self.send_to_remote.is_some() && self.send_to_sources.is_empty() {
            return Err(
                "At least one source file or folder must be provided when using --send-to-remote"
                    .into(),
            );
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;
    #[derive(Parser)]
    struct CliArgs {
        #[command(flatten)]
        general: GeneralArgs,
    }
    #[test]
    fn test_general_paths() {
        let args = CliArgs::parse_from([
            "rclone-manager",
            "--data-dir",
            "/data",
            "--cache-dir",
            "/cache",
        ]);
        assert_eq!(args.general.data_dir, Some(PathBuf::from("/data")));
        assert_eq!(args.general.cache_dir, Some(PathBuf::from("/cache")));
    }

    #[test]
    fn version_report_gives_the_version_then_the_system_and_the_build() {
        let report = version_report(None);
        let mut lines = report.lines();
        assert_eq!(lines.next(), Some(concat!("v", env!("CARGO_PKG_VERSION"))));
        for prefix in [
            "- os/version: ",
            "- os/kernel: ",
            "- os/type: ",
            "- os/arch: ",
            "- rust/version: ",
            "- rust/target: ",
            "- rust/features: ",
        ] {
            assert!(
                lines.next().is_some_and(|line| line.starts_with(prefix)),
                "{report}"
            );
        }
        assert_eq!(lines.next(), None);
    }

    #[test]
    fn version_report_names_the_web_view_only_where_there_is_one() {
        assert!(!version_report(None).contains("webview"));
        assert!(version_report(Some("2.50.0".into())).ends_with("\n- webview/version: 2.50.0"));
    }

    #[test]
    fn print_paths_is_off_unless_asked_for() {
        assert!(!CliArgs::parse_from(["rclone-manager"]).general.print_paths);
        assert!(
            CliArgs::parse_from(["rclone-manager", "--print-paths"])
                .general
                .print_paths
        );
    }

    #[test]
    fn test_send_to_args() {
        let args = CliArgs::parse_from([
            "rclone-manager",
            "--send-to-remote",
            "Dropbox:",
            "--send-to-path",
            "/Photos",
            "C:\\file1.txt",
            "C:\\file2.txt",
        ]);
        assert_eq!(args.general.send_to_remote, Some("Dropbox:".to_string()));
        assert_eq!(args.general.send_to_path, Some("/Photos".to_string()));
        assert_eq!(
            args.general.send_to_sources,
            vec![
                PathBuf::from("C:\\file1.txt"),
                PathBuf::from("C:\\file2.txt")
            ]
        );
    }

    #[test]
    fn test_validate_send_to() {
        // Failing: path without remote
        let args = CliArgs::parse_from(["rclone-manager", "--send-to-path", "/Photos"]);
        assert!(args.general.validate().is_err());

        // Failing: remote without sources
        let args = CliArgs::parse_from(["rclone-manager", "--send-to-remote", "Dropbox:"]);
        assert!(args.general.validate().is_err());

        // Passing: remote with sources
        let args = CliArgs::parse_from([
            "rclone-manager",
            "--send-to-remote",
            "Dropbox:",
            "/file.txt",
        ]);
        assert!(args.general.validate().is_ok());

        // Passing: remote, path, and sources
        let args = CliArgs::parse_from([
            "rclone-manager",
            "--send-to-remote",
            "Dropbox:",
            "--send-to-path",
            "/Photos",
            "/file.txt",
        ]);
        assert!(args.general.validate().is_ok());
    }
}
