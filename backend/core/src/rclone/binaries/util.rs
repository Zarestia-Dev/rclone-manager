use log::{debug, error, info};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::{fs, io, path::Path};

#[cfg(windows)]
pub const RCLONE_EXECUTABLE: &str = "rclone.exe";
#[cfg(not(windows))]
pub const RCLONE_EXECUTABLE: &str = "rclone";

/// The architecture as rclone names it in its release files. Rust reports every
/// 32-bit ARM as `arm`; rclone builds `arm` (GOARM=5), `arm-v6` and `arm-v7`
/// (`osarches` in its `bin/cross-compile.go`), so the target features decide.
#[must_use]
pub fn get_arch() -> String {
    arch_name(
        std::env::consts::ARCH,
        cfg!(target_feature = "v7"),
        cfg!(target_feature = "v6"),
    )
}

fn arch_name(arch: &str, v7: bool, v6: bool) -> String {
    match arch {
        "x86_64" => "amd64",
        "aarch64" => "arm64",
        // Rust's `x86` is i586/i686; there is no `i686` architecture name.
        "x86" => "386",
        // ARMv7 implies ARMv6, so it is tested first.
        "arm" if v7 => "arm-v7",
        "arm" if v6 => "arm-v6",
        "arm" => "arm",
        _ => "unknown",
    }
    .into()
}

/// Puts the rclone at `from` into the folder `to`. It is copied beside the target and moved over
/// it: a running binary cannot be written to, and a copy that fails leaves the old one whole.
pub fn install_binary(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;

    let mut staged = tempfile::Builder::new()
        .prefix(".rclone-install-")
        .tempfile_in(to)?;
    io::copy(&mut File::open(from)?, staged.as_file_mut())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        let mode = crate::utils::constants::EXEC_MODE;
        staged
            .as_file()
            .set_permissions(fs::Permissions::from_mode(mode))?;
    }
    staged.as_file().sync_all()?;

    let target = to.join(RCLONE_EXECUTABLE);
    staged.into_temp_path().persist(&target)?;
    info!("Installed rclone at {}", target.display());
    Ok(())
}

pub fn compute_sha256<P: AsRef<Path>>(path: P) -> io::Result<String> {
    use std::io::Read;
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 8192];
    loop {
        let bytes_read = file.read(&mut buffer)?;
        if bytes_read == 0 {
            break;
        }
        hasher.update(&buffer[..bytes_read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// The text of a small file on the internet.
pub(super) async fn fetch_text(url: &str) -> Result<String, String> {
    let response = crate::utils::http_client::DOWNLOAD_CLIENT
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| e.to_string())?;
    response.text().await.map_err(|e| e.to_string())
}

/// `<hash>  <file>` line of SHA256SUMS; the file name must match exactly.
fn checksum_for<'a>(line: &'a str, file: &str) -> Option<&'a str> {
    let mut parts = line.split_whitespace();
    let (hash, name) = (parts.next()?, parts.next()?);
    (name.trim_start_matches('*') == file && parts.next().is_none()).then_some(hash)
}

/// Verifies the downloaded rclone zip against its official SHA256 hash.
pub async fn verify_rclone_sha256(
    zip_path: &Path,
    version: &str,
    platform_zip_name: &str,
) -> Result<(), String> {
    let sha_url = format!("https://downloads.rclone.org/{version}/SHA256SUMS");
    debug!("Verifying {platform_zip_name} against {sha_url}");
    let text = fetch_text(&sha_url).await.map_err(
        |e| crate::localized_error!("backendErrors.rclone.downloadFailed", "error" => e),
    )?;

    let wanted_hash = text
        .lines()
        .find_map(|line| checksum_for(line, platform_zip_name))
        .ok_or_else(|| {
            crate::localized_error!(
                "backendErrors.rclone.releaseFileMissing",
                "release" => sha_url,
                "file" => platform_zip_name
            )
        })?;

    let computed_hash = compute_sha256(zip_path.join(platform_zip_name))
        .map_err(|e| crate::localized_error!("backendErrors.file.ioError", "error" => e))?;

    if wanted_hash == computed_hash {
        Ok(())
    } else {
        error!("SHA256 of {platform_zip_name} is {computed_hash}, expected {wanted_hash}");
        Err(crate::localized_error!(
            "backendErrors.rclone.checksumMismatch"
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn checksum_lines_match_the_exact_file_name() {
        let arm = "aaa  rclone-v1.0.0-linux-arm.zip";
        let arm_v7 = "bbb  rclone-v1.0.0-linux-arm-v7.zip";
        assert_eq!(
            checksum_for(arm, "rclone-v1.0.0-linux-arm.zip"),
            Some("aaa")
        );
        assert_eq!(checksum_for(arm_v7, "rclone-v1.0.0-linux-arm.zip"), None);
        assert_eq!(
            checksum_for(
                "xx-rclone-v1.0.0-linux-arm.zip",
                "rclone-v1.0.0-linux-arm.zip"
            ),
            None
        );
        assert_eq!(checksum_for("ccc *file.zip", "file.zip"), Some("ccc"));
        assert_eq!(
            checksum_for("-----BEGIN PGP SIGNATURE-----", "file.zip"),
            None
        );
    }

    #[cfg(unix)]
    #[test]
    fn an_install_replaces_a_running_binary() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join(RCLONE_EXECUTABLE);
        fs::copy("/bin/sleep", &target).unwrap();
        let mut running = std::process::Command::new(&target)
            .arg("30")
            .spawn()
            .unwrap();
        let new = dir.path().join("new");
        fs::write(&new, "new version").unwrap();

        let installed = install_binary(&new, dir.path());
        running.kill().unwrap();
        running.wait().unwrap();

        installed.unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "new version");
        assert_ne!(
            fs::metadata(&target).unwrap().permissions().mode() & 0o111,
            0
        );
        // Nothing but the two binaries is left behind.
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn test_get_arch_returns_known_value() {
        let arch = get_arch();
        // Should return one of the known architecture mappings
        assert!(
            ["amd64", "arm64", "386", "unknown"].contains(&arch.as_str()),
            "Unexpected arch: {}",
            arch
        );
    }

    #[test]
    fn arch_names_follow_rclones_release_files() {
        assert_eq!(arch_name("x86_64", false, false), "amd64");
        assert_eq!(arch_name("aarch64", false, false), "arm64");
        assert_eq!(arch_name("x86", false, false), "386");
        assert_eq!(arch_name("arm", true, true), "arm-v7");
        assert_eq!(arch_name("arm", false, true), "arm-v6");
        assert_eq!(arch_name("arm", false, false), "arm");
        // `i686` is never what Rust reports; riscv64 and the like have no rclone build.
        assert_eq!(arch_name("i686", false, false), "unknown");
        assert_eq!(arch_name("riscv64", false, false), "unknown");
        assert_eq!(arch_name("", false, false), "unknown");
    }

    #[test]
    fn test_get_arch_is_consistent() {
        // Multiple calls should return the same value
        let arch1 = get_arch();
        let arch2 = get_arch();
        assert_eq!(arch1, arch2);
    }

    #[test]
    fn test_compute_sha256_known_content() {
        // Create a temp file with known content
        let temp_dir = std::env::temp_dir();
        let test_file = temp_dir.join("sha256_test_file.txt");

        let content = b"Hello, World!";
        {
            let mut file = File::create(&test_file).expect("Failed to create test file");
            file.write_all(content)
                .expect("Failed to write test content");
        }

        let hash = compute_sha256(&test_file).expect("Failed to compute hash");

        // Known SHA256 of "Hello, World!"
        let expected = "dffd6021bb2bd5b0af676290809ec3a53191dd81c7f70a4b28688a362182986f";
        assert_eq!(hash, expected);

        // Cleanup
        std::fs::remove_file(&test_file).ok();
    }

    #[test]
    fn test_compute_sha256_nonexistent_file() {
        let error = compute_sha256("/nonexistent/path/to/file.txt").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn test_compute_sha256_empty_file() {
        let temp_dir = std::env::temp_dir();
        let test_file = temp_dir.join("sha256_empty_file.txt");

        {
            File::create(&test_file).expect("Failed to create test file");
        }

        let hash = compute_sha256(&test_file).expect("Failed to compute hash");

        // Known SHA256 of empty content
        let expected = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
        assert_eq!(hash, expected);

        // Cleanup
        std::fs::remove_file(&test_file).ok();
    }
}
