use log::{debug, info};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::{fs, path::Path};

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

pub fn safe_copy_rclone(from: &Path, to: &Path, binary_name: &str) -> Result<(), String> {
    // Create directory if it doesn't exist
    fs::create_dir_all(to).map_err(|e| format!("Failed to create directory: {e}"))?;

    let target = to.join(binary_name);

    if target.exists() && fs::metadata(&target).map(|m| m.len() == 0).unwrap_or(true) {
        info!("⚠️ Found broken Rclone binary. Deleting...");
        fs::remove_file(&target).map_err(|e| e.to_string())?;
    }

    fs::copy(from, &target).map_err(|e| e.to_string())?;
    info!("✅ Copied Rclone binary to {target:?}");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        let mut perms = fs::metadata(&target)
            .map_err(|e| format!("Failed to read metadata: {e}"))?
            .permissions();
        perms.set_mode(crate::utils::constants::EXEC_MODE);
        fs::set_permissions(&target, perms)
            .map_err(|e| format!("Failed to set permissions: {e}"))?;

        info!("🔒 Executable permissions set for {target:?}");

        let perms = fs::metadata(&target)
            .map_err(|e| format!("Failed to verify permissions: {e}"))?
            .permissions();

        debug!("Final permissions: {:o}", perms.mode());

        File::open(&target)
            .and_then(|file| file.sync_all())
            .map_err(|e| format!("Failed to sync file to disk: {e}"))?;
    }

    Ok(())
}

pub fn compute_sha256<P: AsRef<Path>>(path: P) -> Result<String, String> {
    use std::io::Read;
    let mut file = File::open(&path).map_err(|e| format!("Failed to open file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 8192];

    loop {
        let bytes_read = file
            .read(&mut buffer)
            .map_err(|e| format!("Hashing failed: {e}"))?;
        if bytes_read == 0 {
            break;
        }
        hasher.update(&buffer[..bytes_read]);
    }

    let result = hasher.finalize();
    Ok(result.iter().map(|b| format!("{b:02x}")).collect())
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

    debug!("Fetching SHA256SUMS from: {sha_url}");
    debug!("Verifying file: {platform_zip_name}");
    debug!("Using zip path: {}", zip_path.display());
    debug!("Using version: {version}");
    debug!("Using platform zip name: {platform_zip_name}");
    debug!("Using SHA256SUMS URL: {sha_url}");

    let response = crate::utils::http_client::client_builder()
        .build()
        .map_err(|e| format!("Failed to fetch SHA256SUMS: {e}"))?
        .get(&sha_url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch SHA256SUMS: {e}"))?;
    let text = response
        .text()
        .await
        .map_err(|e| format!("Failed to read SHA256SUMS: {e}"))?;

    let wanted_hash = text
        .lines()
        .find_map(|line| checksum_for(line, platform_zip_name))
        .ok_or_else(|| format!("Could not find hash for file: {platform_zip_name}"))?;

    let computed_hash = compute_sha256(zip_path.join(platform_zip_name))?;

    if wanted_hash == computed_hash {
        Ok(())
    } else {
        Err(format!(
            "SHA256 mismatch!\nExpected: {wanted_hash}\nActual:   {computed_hash}"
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
        let result = compute_sha256("/nonexistent/path/to/file.txt");
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("Failed to open file"));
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
