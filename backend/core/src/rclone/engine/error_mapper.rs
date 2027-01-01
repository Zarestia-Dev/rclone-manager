//! Centralized Rclone error classifier and mapper.
//!
//! Categorizes raw Go, FUSE, OS, and Rclone CLI runtime error strings directly extracted from
//! the Rclone source code (`fs/`, `cmd/mount/`, `cmd/cmount/`, `cmd/mountlib/`, `cmd/serve/`, `vfs/`)
//! into structured `localized_error!(...)` JSON strings.

/// Categorizes a raw Rclone or OS error message into a structured localization key.
/// Returns `Some(json_error)` if a known pattern matches, or `None` otherwise.
#[must_use]
pub fn map_rclone_error(raw_error: &str) -> Option<String> {
    let trimmed = raw_error.trim();
    if trimmed.is_empty() {
        return None;
    }

    let raw_lower = trimmed.to_lowercase();

    // -------------------------------------------------------------------------
    // 1. Mount errors (Source: rclone/cmd/mountlib/, rclone/cmd/cmount/, rclone/cmd/mount/)
    // -------------------------------------------------------------------------

    // rclone/cmd/cmount/mountpoint_windows.go: "mountpoint path already exists"
    if raw_lower.contains("mountpoint path already exists") {
        return Some(crate::localized_error!(
            "backendErrors.mount.windowsTargetAlreadyExists"
        ));
    }

    // rclone/cmd/mountlib/check_linux.go: "directory already mounted, use --allow-non-empty to mount anyway"
    // rclone/cmd/mountlib/utils.go: "mount point ... and directory to be mounted ... mustn't overlap"
    if raw_lower.contains("directory already mounted")
        || raw_lower.contains("already mounted, use --allow-non-empty")
        || (raw_lower.contains("directory to be mounted") && raw_lower.contains("mustn't overlap"))
        || raw_lower.contains("already mounted")
    {
        return Some(crate::localized_error!(
            "backendErrors.mount.directoryAlreadyMounted"
        ));
    }

    // rclone/cmd/mountlib/utils.go: "%q is not empty, use --allow-non-empty to mount anyway"
    // rclone/fs/fs.go: "directory not empty"
    if raw_lower.contains("is not empty, use --allow-non-empty")
        || raw_lower.contains("directory not empty")
        || raw_lower.contains("folder is not empty")
        || raw_lower.contains("folder not empty")
    {
        return Some(crate::localized_error!(
            "backendErrors.mount.directoryNotEmpty"
        ));
    }

    // rclone/cmd/cmount/mount.go: "cannot find winfsp" / "Install WinFsp from https://winfsp.dev/rel/"
    if raw_lower.contains("cannot find winfsp")
        || raw_lower.contains("winfsp is not installed")
        || raw_lower.contains("cannot find winfsp-fuse")
        || raw_lower.contains("winfsp.dll")
    {
        return Some(crate::localized_error!("backendErrors.mount.winfspMissing"));
    }

    // cgofuse/fuse/host.go, which rclone's builds for macOS mount with: "cgofuse: cannot find FUSE"
    if raw_lower.contains("cannot find fuse") {
        return Some(if cfg!(target_os = "macos") {
            crate::localized_error!("backendErrors.mount.macfuseMissing")
        } else {
            crate::localized_error!("backendErrors.mount.fuseMissing")
        });
    }

    // Linux FUSE errors (fusermount, fusermount3, /dev/fuse)
    // bazil.org/fuse/mount_linux.go: `fusermount: exec: "fusermount3": executable file not found in $PATH`
    if raw_lower.contains("fusermount3: not found")
        || raw_lower.contains("fusermount: not found")
        || (raw_lower.contains("fusermount") && raw_lower.contains("executable file not found"))
        || raw_lower.contains("fuse: device not found")
        || raw_lower.contains("failed to exec mount: no such file or directory")
    {
        return Some(crate::localized_error!("backendErrors.mount.fuseMissing"));
    }

    // macOS FUSE errors (macfuse, fuse-t)
    if raw_lower.contains("macfuse")
        || raw_lower.contains("mount_macfuse: not found")
        || raw_lower.contains("fuse-t: not found")
    {
        return Some(crate::localized_error!(
            "backendErrors.mount.macfuseMissing"
        ));
    }

    // rclone/cmd/cmount/mountpoint_windows.go: "could not find unused drive letter" (`*` or a UNC target)
    if raw_lower.contains("could not find unused drive letter") {
        return Some(crate::localized_error!(
            "backendErrors.mount.noFreeDriveLetter"
        ));
    }

    if raw_lower.contains("drive letter") && raw_lower.contains("already in use") {
        return Some(crate::localized_error!(
            "backendErrors.mount.driveLetterInUse"
        ));
    }

    // FUSE permission errors (rclone/fs/fs.go: "permission denied")
    if raw_lower.contains("cannot open /dev/fuse")
        || (raw_lower.contains("fuse") && raw_lower.contains("permission denied"))
    {
        return Some(crate::localized_error!(
            "backendErrors.mount.permissionDenied"
        ));
    }

    // FUSE busy errors (fusermount/fusermount3: "Device or resource busy", "target is busy")
    if raw_lower.contains("device or resource busy") || raw_lower.contains("target is busy") {
        return Some(crate::localized_error!("backendErrors.mount.deviceBusy"));
    }

    // -------------------------------------------------------------------------
    // 2. Serve / Network Bind errors (Source: rclone/cmd/serve/, rclone/lib/http/)
    // -------------------------------------------------------------------------

    // OS socket binding error: "listen tcp ...: bind: address already in use" (Unix)
    // "only one usage of each socket address (protocol/network address/port) is normally permitted" (Windows WSAEADDRINUSE)
    if raw_lower.contains("bind: address already in use")
        || raw_lower.contains("only one usage of each socket address")
        || raw_lower.contains("address already in use")
    {
        return Some(crate::localized_error!(
            "backendErrors.serve.addressAlreadyInUse"
        ));
    }

    // Privileged port error (< 1024 without root): "listen tcp :80: bind: permission denied"
    if (raw_lower.contains("listen tcp") && raw_lower.contains("permission denied"))
        || (raw_lower.contains("listen udp") && raw_lower.contains("permission denied"))
        || raw_lower.contains("bind: permission denied")
    {
        return Some(crate::localized_error!(
            "backendErrors.serve.privilegedPort"
        ));
    }

    // TLS / Certificate errors (rclone/lib/http/server.go: "can't listen on ...: tls config required")
    if raw_lower.contains("tls: bad certificate")
        || raw_lower.contains("tls: failed to parse")
        || raw_lower.contains("tls certificate")
        || raw_lower.contains("tls config required")
        || raw_lower.contains("invalid min-tls-version")
    {
        return Some(crate::localized_error!("backendErrors.serve.tlsError"));
    }

    // -------------------------------------------------------------------------
    // 3. Remote / Authentication / Network errors (Source: rclone/fs/, rclone/fs/fserrors/)
    // -------------------------------------------------------------------------

    // OAuth2 / Token expiration / 401 Unauthorized (Source: rclone/lib/oauthutil/oauthutil.go)
    if raw_lower.contains("oauth2: cannot fetch token")
        || raw_lower.contains("invalid_grant")
        || raw_lower.contains("token expired")
        || raw_lower.contains("token has been revoked")
        || raw_lower.contains("empty token found")
        || raw_lower.contains("config reconnect")
        || raw_lower.contains("refreshing token with")
        || raw_lower.contains("couldn't fetch token")
        || raw_lower.contains("failed to get token")
        || (raw_lower.contains("401") && raw_lower.contains("unauthorized"))
    {
        return Some(match remote_to_reconnect(trimmed) {
            Some(remote) => {
                crate::localized_error!("backendErrors.remote.authExpired", "remote" => remote)
            }
            None => crate::localized_error!("backendErrors.remote.authExpired"),
        });
    }

    // Quota / Rate limiting (Google Drive, OneDrive, S3, Dropbox rate limits)
    if raw_lower.contains("ratelimitexceeded")
        || raw_lower.contains("user rate limit exceeded")
        || raw_lower.contains("quota exceeded")
        || raw_lower.contains("out of quota")
        || raw_lower.contains("too many requests")
        || raw_lower.contains("429 too many requests")
        || raw_lower.contains("apiratelimitexceeded")
    {
        return Some(crate::localized_error!(
            "backendErrors.remote.quotaExceeded"
        ));
    }

    // Network transport / connection errors (rclone/fs/fserrors/error.go: retriableErrorStrings)
    if raw_lower.contains("no such host")
        || raw_lower.contains("network is unreachable")
        || raw_lower.contains("connection reset by peer")
        || raw_lower.contains("i/o timeout")
        || raw_lower.contains("context deadline exceeded")
        || raw_lower.contains("connection refused")
        || raw_lower.contains("connectex:")
        || raw_lower.contains("use of closed network connection")
        || raw_lower.contains("transport connection broken")
        || raw_lower.contains("server closed idle connection")
        || raw_lower.contains("http2: server sent goaway")
    {
        return Some(crate::localized_error!("backendErrors.remote.networkError"));
    }

    // rclone/fs/newfs.go: `didn't find section in config file ("drive")`: the remote is not in
    // the rclone config, which is not a missing folder.
    if let Some((_, rest)) = raw_error.split_once("didn't find section in config file (\"")
        && let Some((remote, _)) = rest.split_once("\")")
    {
        return Some(crate::localized_error!(
            "backendErrors.remote.notInConfig",
            "remote" => remote
        ));
    }

    // Object / Directory / Config not found (rclone/fs/fs.go: ErrorDirNotFound, ErrorObjectNotFound, ErrorNotFoundInConfigFile)
    if raw_lower.contains("directory not found")
        || raw_lower.contains("object not found")
        || raw_lower.contains("didn't find section in config file")
        || raw_lower.contains("config file not found")
        || raw_lower.contains("404 not found")
        || raw_lower.contains("item not found")
    {
        return Some(crate::localized_error!("backendErrors.remote.notFound"));
    }

    // -------------------------------------------------------------------------
    // 4. File / Filesystem / Disk errors (Source: rclone/fs/, rclone/vfs/)
    // -------------------------------------------------------------------------

    // Out of disk space (rclone/vfs/vfscache/item.go: "no space left on device")
    if raw_lower.contains("no space left on device")
        || raw_lower.contains("disk is full")
        || raw_lower.contains("there is not enough space on the disk")
    {
        return Some(crate::localized_error!("backendErrors.file.diskFull"));
    }

    // File lock / Concurrency issues (Windows ERROR_SHARING_VIOLATION / Unix ETXTBSY / EBUSY)
    if raw_lower.contains("text file busy")
        || raw_lower.contains("the process cannot access the file")
        || raw_lower.contains("file is locked")
        || raw_lower.contains("resource temporarily unavailable")
    {
        return Some(crate::localized_error!("backendErrors.file.fileLocked"));
    }

    // Read-only filesystem / write protection (rclone/fs/fs.go: ErrorImmutableModified)
    if raw_lower.contains("read-only file system")
        || raw_lower.contains("write-protected")
        || raw_lower.contains("immutable file modified")
    {
        return Some(crate::localized_error!("backendErrors.file.readOnly"));
    }

    // -------------------------------------------------------------------------
    // 5. Transfer paths (Source: rclone/fs/fs.go, rclone/fs/operations/operations.go)
    // -------------------------------------------------------------------------

    // rclone/fs/fs.go ErrorOverlapping: "can't sync or move files on overlapping remotes (try
    // excluding the destination with a filter rule)"
    if raw_lower.contains("overlapping remotes") {
        return Some(crate::localized_error!(
            "backendErrors.operations.overlappingRemotes"
        ));
    }

    // rclone/fs/operations/operations.go: "destination and parameter to --backup-dir mustn't
    // overlap", "source and parameter to --backup-dir mustn't overlap"
    if raw_lower.contains("--backup-dir mustn't overlap") {
        return Some(crate::localized_error!(
            "backendErrors.operations.backupDirOverlaps"
        ));
    }

    // rclone/cmd/bisync/operations.go ErrBisyncAborted: "bisync aborted" is the whole answer to
    // every critical error. The error itself is only in rclone's log. Unless "resilient" applies,
    // rclone then renames the listings to `.lst-err` and stops every later run the same way until
    // one with "resync", so the message says how to get going again. The job names the path
    // first: "remote:path: bisync aborted".
    if raw_lower == "bisync aborted" || raw_lower.ends_with(": bisync aborted") {
        return Some(crate::localized_error!(
            "backendErrors.operations.bisyncAborted"
        ));
    }

    // -------------------------------------------------------------------------
    // 6. Checksum & Corruption (Source: rclone/fs/operations/check.go)
    // -------------------------------------------------------------------------

    // Checksum & Corruption errors: "corrupted on transfer", "checksum mismatch", "files differ", "contents differ"
    if raw_lower.contains("corrupted on transfer")
        || raw_lower.contains("checksum mismatch")
        || raw_lower.contains("differ on transfer")
        || raw_lower.contains("files differ")
        || raw_lower.contains("contents differ")
    {
        return Some(crate::localized_error!(
            "backendErrors.job.corruptedTransfer"
        ));
    }

    None
}

/// The remote rclone asks to sign in to again (`rclone config reconnect drive:`). It is often not the
/// one the job names: the other side, or the remote below a crypt or a union. Rclone writes a
/// remote with options as `drive{hash}`, and some backends name none (`<remote name>`).
fn remote_to_reconnect(raw_error: &str) -> Option<&str> {
    let (_, rest) = raw_error.split_once("config reconnect ")?;
    let (remote, _) = rest.split_once(':')?;
    let name = remote.split('{').next()?;
    (!name.is_empty() && !name.contains('<')).then_some(name)
}

/// Maps a job execution error to a localized message, falling back to the raw error.
#[must_use]
pub fn map_or_wrap_job_error(raw_error: &str) -> String {
    let trimmed = raw_error.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    if let Some(mapped) = map_rclone_error(trimmed) {
        mapped
    } else {
        trimmed.to_string()
    }
}

/// Maps a serve execution error to a localized message, falling back to `backendErrors.serve.startFailed`.
#[must_use]
pub fn map_or_wrap_serve_error(raw_error: &str) -> String {
    let trimmed = raw_error.trim();
    if trimmed.is_empty() {
        return crate::localized_error!("backendErrors.serve.startFailed", "error" => "");
    }

    if let Some(mapped) = map_rclone_error(trimmed) {
        mapped
    } else {
        crate::localized_error!("backendErrors.serve.startFailed", "error" => trimmed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_mount_directory_already_mounted_linux() {
        let err = "failed to mount FUSE fs: directory already mounted, use --allow-non-empty to mount anyway: /home/user/mount";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.mount.directoryAlreadyMounted".to_string())
        );
    }

    #[test]
    fn test_mount_windows_path_already_exists() {
        for target in [r"D:\test\test.txt", r"C:\mount", "X:"] {
            let err = format!("failed to mount FUSE fs: mountpoint path already exists: {target}");
            assert_eq!(
                map_rclone_error(&err),
                Some("backendErrors.mount.windowsTargetAlreadyExists".to_string())
            );
        }
    }

    #[test]
    fn test_mount_overlapping_paths() {
        let err = "mount point \"/mnt/a\" (\"/mnt/a\") and directory to be mounted \"/mnt/a/b\" (\"/mnt/a/b\") mustn't overlap";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.mount.directoryAlreadyMounted".to_string())
        );
    }

    #[test]
    fn test_transfer_overlaps_are_not_mount_errors() {
        let sync = "rclone RPC failed: sync/sync -> HTTP 500: can't sync or move files on overlapping remotes (try excluding the destination with a filter rule)";
        assert_eq!(
            map_rclone_error(sync),
            Some("backendErrors.operations.overlappingRemotes".to_string())
        );
        for side in ["destination", "source"] {
            let err = format!("{side} and parameter to --backup-dir mustn't overlap");
            assert_eq!(
                map_rclone_error(&err),
                Some("backendErrors.operations.backupDirOverlaps".to_string())
            );
        }
    }

    #[test]
    fn test_mount_directory_not_empty() {
        let err = "\"/mnt/data\" is not empty, use --allow-non-empty to mount anyway";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.mount.directoryNotEmpty".to_string())
        );
    }

    #[test]
    fn test_mount_winfsp_missing() {
        let err = "cgofuse: cannot find winfsp";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.mount.winfspMissing".to_string())
        );
    }

    #[test]
    fn test_mount_fuse_missing() {
        for err in [
            "fusermount3: not found",
            r#"failed to mount FUSE fs: fusermount: exec: "fusermount3": executable file not found in $PATH"#,
        ] {
            assert_eq!(
                map_rclone_error(err),
                Some("backendErrors.mount.fuseMissing".to_string()),
                "{err}"
            );
        }
        let expected = if cfg!(target_os = "macos") {
            "backendErrors.mount.macfuseMissing"
        } else {
            "backendErrors.mount.fuseMissing"
        };
        assert_eq!(
            map_rclone_error("failed to mount FUSE fs: mount failed: cgofuse: cannot find FUSE"),
            Some(expected.to_string())
        );
    }

    #[test]
    fn test_mount_drive_letter_exhausted() {
        let err = "could not find unused drive letter";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.mount.noFreeDriveLetter".to_string())
        );
        assert_eq!(
            map_rclone_error("drive letter X: is already in use"),
            Some("backendErrors.mount.driveLetterInUse".to_string())
        );
    }

    #[test]
    fn test_mount_device_busy() {
        let err = "rclone RPC failed: mount/unmount -> HTTP 500: exit status 1: fusermount3: failed to unmount /mnt/data: Device or resource busy";
        let mapped = map_rclone_error(err);
        assert_eq!(mapped, Some("backendErrors.mount.deviceBusy".to_string()));
    }

    #[test]
    fn test_serve_address_already_in_use() {
        let err = "rclone RPC failed: serve/start -> HTTP 500: could not start serve \"http\": failed to init server: listen tcp 127.0.0.1:8080: bind: address already in use";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.serve.addressAlreadyInUse".to_string())
        );
    }

    #[test]
    fn test_remote_section_not_found() {
        let err = "didn't find section in config file";
        let mapped = map_rclone_error(err);
        assert_eq!(mapped, Some("backendErrors.remote.notFound".to_string()));
    }

    #[test]
    fn a_remote_missing_from_the_config_is_named() {
        let err = r#"rclone RPC failed: mount/mount -> HTTP 500: failed to create file system for "drive:folder": didn't find section in config file ("drive")"#;
        let mapped = map_rclone_error(err).unwrap();
        assert!(
            mapped.contains("backendErrors.remote.notInConfig"),
            "{mapped}"
        );
        assert!(mapped.contains(r#""remote":"drive""#), "{mapped}");
    }

    #[test]
    fn test_remote_auth_expired() {
        let err = "Failed to create file system: oauth2: cannot fetch token: 400 Bad Request";
        let mapped = map_rclone_error(err);
        assert_eq!(mapped, Some("backendErrors.remote.authExpired".to_string()));
    }

    #[test]
    fn an_expired_sign_in_names_the_remote_rclone_asks_for() {
        for err in [
            r#"failed to configure google photos: empty token found - please run "rclone config reconnect photos:""#,
            r#"couldn't fetch token: invalid_grant: maybe token expired? - try refreshing with "rclone config reconnect photos{a1B2c}:""#,
            "failed to get token - please run: rclone config reconnect photos: - unauthorized",
        ] {
            let mapped: serde_json::Value =
                serde_json::from_str(&map_rclone_error(err).unwrap()).unwrap();
            assert_eq!(
                mapped,
                serde_json::json!({
                    "key": "backendErrors.remote.authExpired",
                    "params": { "remote": "photos" },
                }),
                "{err}"
            );
        }
    }

    #[test]
    fn an_expired_sign_in_without_a_remote_name_stays_a_plain_key() {
        for err in [
            "no refresh token found - run `rclone config reconnect`",
            "use the command: rclone config reconnect <remote name>: ",
            r#"empty token found - please run "rclone config reconnect :drive:""#,
        ] {
            assert_eq!(
                map_rclone_error(err),
                Some("backendErrors.remote.authExpired".to_string()),
                "{err}"
            );
        }
    }

    #[test]
    fn test_remote_quota_exceeded() {
        let err = "HTTP 403 Rate Limit Exceeded: User rate limit exceeded";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.remote.quotaExceeded".to_string())
        );
    }

    #[test]
    fn test_disk_full() {
        let err = "write /tmp/file: no space left on device";
        let mapped = map_rclone_error(err);
        assert_eq!(mapped, Some("backendErrors.file.diskFull".to_string()));
    }

    #[test]
    fn test_checksum_and_corruption() {
        let err = "corrupted on transfer: MD5 differ";
        let mapped = map_rclone_error(err);
        assert_eq!(
            mapped,
            Some("backendErrors.job.corruptedTransfer".to_string())
        );
    }

    #[test]
    fn an_aborted_bisync_says_how_to_recover() {
        let expected = Some("backendErrors.operations.bisyncAborted".to_string());
        for err in [
            "bisync aborted",
            "TflCloud:test: bisync aborted",
            "one: bisync aborted; two: bisync aborted",
        ] {
            assert_eq!(map_rclone_error(err), expected, "{err}");
        }
        // Errors that name their own cause keep it.
        for err in [
            "bisync aborted: lock file found",
            "TflCloud:test: path1 bisync aborted early",
        ] {
            assert_eq!(map_rclone_error(err), None, "{err}");
        }
    }

    /// After a critical error rclone renames the listings to `.lst-err`, and every later run
    /// stops at once with the bare text the message replaces (#407).
    #[test]
    #[ignore = "requires the rclone executable with RC support"]
    fn a_bisync_locked_out_by_a_failed_run_says_how_to_recover() {
        use crate::rclone::commands::job_parser::resolve_job_outcome;
        use crate::utils::types::jobs::JobType;
        use serde_json::{Value, json};

        struct Daemon(std::process::Child);
        impl Drop for Daemon {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let directory = tempfile::tempdir().unwrap();
        let [path1, path2, workdir] =
            ["path1", "path2", "workdir"].map(|name| directory.path().join(name));
        for path in [&path1, &path2, &workdir] {
            std::fs::create_dir_all(path).unwrap();
        }
        std::fs::write(path1.join("a.txt"), b"bisync").unwrap();
        let config = directory.path().join("rclone.conf");
        std::fs::write(&config, "").unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        drop(listener);
        let _daemon = Daemon(
            std::process::Command::new("rclone")
                .arg("--config")
                .arg(&config)
                .args(["rcd", "--rc-no-auth", "--rc-addr", &address])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap(),
        );
        for _ in 0..100 {
            if std::net::TcpStream::connect(&address).is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let source = path1.to_str().unwrap().to_string();
        // What the app runs: one bisync in a `job/batch`, as the report shows.
        let bisync = |resync: bool| -> Option<String> {
            let batch = json!({"inputs": [{
                "_path": crate::rclone::endpoints::sync::BISYNC,
                "path1": source,
                "path2": path2,
                "workdir": workdir,
                "resync": resync,
            }]});
            let output = std::process::Command::new("rclone")
                .arg("--config")
                .arg(&config)
                .args(["rc", "--url", &address, "job/batch", "--json"])
                .arg(batch.to_string())
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            let output: Value = serde_json::from_slice(&output.stdout).unwrap();
            let status = json!({"finished": true, "success": true, "error": "", "output": output});
            resolve_job_outcome(&status, &JobType::Bisync, std::slice::from_ref(&source)).error_msg
        };

        assert_eq!(bisync(true), None);
        // What a critical error leaves behind.
        for entry in std::fs::read_dir(&workdir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|extension| extension == "lst") {
                let mut failed = path.clone().into_os_string();
                failed.push("-err");
                std::fs::rename(&path, failed).unwrap();
            }
        }
        let error = bisync(false).expect("the bisync is locked out");
        assert_eq!(error, format!("{source}: bisync aborted"));
        assert_eq!(
            map_rclone_error(&error).as_deref(),
            Some("backendErrors.operations.bisyncAborted")
        );
        // The resync the message asks for gets the bisync going again.
        assert_eq!(bisync(true), None);
        assert_eq!(bisync(false), None);
    }

    #[test]
    fn test_fallback_unmapped_error() {
        let err = "some totally obscure and unique error";
        assert_eq!(map_rclone_error(err), None);

        let result = map_or_wrap_job_error(err);
        assert_eq!(result, err);
    }
}
