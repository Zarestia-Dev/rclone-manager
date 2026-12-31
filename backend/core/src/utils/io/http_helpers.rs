//! Shared HTTP and URI helper utilities.
//!
//! Provides protocol-agnostic URL decoding, path normalization, Range header parsing,
//! protocol prefix stripping, and error-to-status classification shared across both
//! desktop Tauri custom protocol handlers and the server's axum web server.

use http::StatusCode;

/// Reject parent directory components without rejecting names such as `track..mp3`.
pub fn has_parent_path_component(path: &str) -> bool {
    path.split(['/', '\\']).any(|component| component == "..")
}

/// Strips custom protocol prefixes (`scheme://localhost`, `http://scheme.localhost`, `https://scheme.localhost`, `scheme://`).
/// Returns the remaining path slice without re-allocating.
pub fn strip_protocol_prefix<'a>(uri: &'a str, scheme: &str) -> &'a str {
    if let Some(after_scheme) = uri.strip_prefix(scheme) {
        if let Some(rest) = after_scheme.strip_prefix("://localhost") {
            return rest;
        }
        if let Some(rest) = after_scheme.strip_prefix("://") {
            return rest;
        }
    }
    uri.strip_prefix("http://")
        .or_else(|| uri.strip_prefix("https://"))
        .and_then(|rest| rest.strip_prefix(scheme))
        .and_then(|rest| rest.strip_prefix(".localhost"))
        .unwrap_or(uri)
}

/// Strips custom protocol prefixes and trims any leading slash.
/// Useful for schemes where the first path component is a named resource (e.g. remote or action).
pub fn strip_protocol_prefix_trimmed<'a>(uri: &'a str, scheme: &str) -> &'a str {
    let rest = strip_protocol_prefix(uri, scheme);
    rest.strip_prefix('/').unwrap_or(rest)
}

/// Decodes a URL-encoded string, falling back to the original string on failure.
pub fn url_decode(s: &str) -> String {
    urlencoding::decode(s)
        .map(|d| d.into_owned())
        .unwrap_or_else(|_| s.to_string())
}

/// Ensures a remote name has the colon (`:`) rclone expects; `drive:folder` has it already.
pub fn ensure_remote_colon(remote: &str) -> String {
    if remote.contains(':') {
        remote.to_owned()
    } else {
        format!("{remote}:")
    }
}

/// Decodes a remote name and ensures it terminates with a colon (`:`).
pub fn decode_remote_name(remote: &str) -> String {
    ensure_remote_colon(&url_decode(remote))
}

/// Normalizes a decoded path from a URI:
/// - Collapses multiple leading slashes into a single slash (e.g. `//sdcard/...` -> `/sdcard/...`)
/// - Strips the leading slash if the path represents a Windows drive letter (e.g. `/C:/folder` -> `C:/folder`)
pub fn normalize_asset_path(mut path: String) -> String {
    if path.starts_with("//") {
        let non_slash = path.find(|c| c != '/').unwrap_or(path.len());
        path.replace_range(..non_slash - 1, "");
    }
    if path.starts_with('/') && path.chars().nth(2) == Some(':') {
        path.remove(0);
    }
    path
}

/// Parses a standard HTTP `Range` header of the form `bytes=start-end` or `bytes=start-`.
/// Returns `Some((start, end))` if valid, or `None` otherwise.
pub fn parse_byte_range(range_str: &str) -> Option<(u64, Option<u64>)> {
    let stripped = range_str.strip_prefix("bytes=")?;
    let (start, end) = stripped.split_once('-')?;
    let start = parse_decimal(start)?;
    let end = if end.is_empty() {
        None
    } else {
        Some(parse_decimal(end)?)
    };
    if end.is_some_and(|end| end < start) {
        return None;
    }
    Some((start, end))
}

fn parse_decimal(value: &str) -> Option<u64> {
    if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

/// Resolve a single byte range against the actual representation length.
/// Malformed and multipart ranges are ignored; unsatisfiable ranges return 416.
pub fn resolve_byte_range(
    range: Option<&str>,
    total: u64,
) -> Result<Option<(u64, u64)>, StatusCode> {
    let Some(range) = range else {
        return Ok(None);
    };
    let resolved = if let Some(suffix) = range.strip_prefix("bytes=-") {
        let Some(count) = parse_decimal(suffix) else {
            return Ok(None);
        };
        if count == 0 || total == 0 {
            return Err(StatusCode::RANGE_NOT_SATISFIABLE);
        }
        (total.saturating_sub(count), total - 1)
    } else {
        let Some((start, end)) = parse_byte_range(range) else {
            return Ok(None);
        };
        if start >= total {
            return Err(StatusCode::RANGE_NOT_SATISFIABLE);
        }
        (start, end.unwrap_or(total - 1).min(total - 1))
    };
    Ok(Some(resolved))
}

/// Types a browser executes or renders with scripting when opened directly.
pub fn is_active_content(mime: &str) -> bool {
    matches!(mime, "text/html" | "text/xml" | "application/xml") || mime.ends_with("+xml")
}

/// Maps an error message to a suitable HTTP status code.
pub fn classify_error_status(err_msg: &str) -> StatusCode {
    let lower = err_msg.to_lowercase();
    if lower.contains("not found") {
        StatusCode::NOT_FOUND
    } else if lower.contains("being used by another process")
        || lower.contains("locked")
        || lower.contains("text file busy")
        || lower.contains("the process cannot access the file")
        || lower.contains("resource temporarily unavailable")
    {
        StatusCode::LOCKED
    } else if lower.contains("access is denied")
        || lower.contains("permission denied")
        || lower.contains("read-only file system")
        || lower.contains("write-protected")
        || lower.contains("path traversal denied")
    {
        StatusCode::FORBIDDEN
    } else {
        StatusCode::INTERNAL_SERVER_ERROR
    }
}

/// Sanitizes a filename to only contain safe ASCII characters, replacing unsafe characters with `_`.
/// Falls back to `"file"` if the result contains only placeholder/separator characters.
pub fn sanitize_filename(name: &str) -> String {
    let sanitized: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if sanitized.chars().all(|c| c == '_' || c == '.' || c == ' ') {
        "file".to_string()
    } else {
        sanitized
    }
}

/// Builds an RFC 5987 / RFC 6266 compliant `Content-Disposition` header string.
/// Provides an ASCII fallback `filename="..."` and a UTF-8 encoded `filename*=UTF-8''...`.
pub fn content_disposition(download: bool, filename: &str) -> String {
    let disposition_type = if download { "attachment" } else { "inline" };
    let ascii_clean = sanitize_filename(filename);
    let encoded_filename = urlencoding::encode(filename);

    format!("{disposition_type}; filename=\"{ascii_clean}\"; filename*=UTF-8''{encoded_filename}")
}

#[cfg(test)]
mod tests {
    #[test]
    fn remote_names_gain_one_trailing_colon() {
        assert_eq!(super::ensure_remote_colon("drive"), "drive:");
        assert_eq!(super::ensure_remote_colon("drive:"), "drive:");
        assert_eq!(super::ensure_remote_colon("drive:a/b"), "drive:a/b");
        assert_eq!(super::ensure_remote_colon(""), ":");
        assert_eq!(super::decode_remote_name("my%20drive"), "my drive:");
    }

    #[test]
    fn parent_components_are_distinguished_from_valid_filenames() {
        for path in ["..", "../song.mp3", "/music/../song", r"C:\music\..\song"] {
            assert!(super::has_parent_path_component(path));
        }
        for path in ["", "/music/song..mp3", ".../song", "..hidden/song"] {
            assert!(!super::has_parent_path_component(path));
        }
    }
    use super::*;

    #[test]
    fn only_scriptable_types_are_active() {
        for mime in [
            "text/html",
            "image/svg+xml",
            "application/xhtml+xml",
            "application/mathml+xml",
            "text/xml",
        ] {
            assert!(is_active_content(mime), "{mime}");
        }
        for mime in ["application/pdf", "audio/mpeg", "image/png", "text/plain"] {
            assert!(!is_active_content(mime), "{mime}");
        }
    }

    #[test]
    fn test_strip_protocol_prefix() {
        // Unix format
        assert_eq!(
            strip_protocol_prefix("rclone://remote/path/file.txt", "rclone"),
            "remote/path/file.txt"
        );
        // Windows WebView2 format
        assert_eq!(
            strip_protocol_prefix("rclone://localhost/remote/path/file.txt", "rclone"),
            "/remote/path/file.txt"
        );
        // HTTP fallback format
        assert_eq!(
            strip_protocol_prefix("http://rclone.localhost/remote/path/file.txt", "rclone"),
            "/remote/path/file.txt"
        );
        // HTTPS fallback format
        assert_eq!(
            strip_protocol_prefix("https://rclone.localhost/remote/path/file.txt", "rclone"),
            "/remote/path/file.txt"
        );
        // Local asset retains leading slash
        assert_eq!(
            strip_protocol_prefix("local-asset://localhost/home/user/music.mp3", "local-asset"),
            "/home/user/music.mp3"
        );
        assert_eq!(
            strip_protocol_prefix("local-asset:///home/user/music.mp3", "local-asset"),
            "/home/user/music.mp3"
        );
        assert_eq!(
            strip_protocol_prefix(
                "http://local-asset.localhost/home/user/music.mp3",
                "local-asset"
            ),
            "/home/user/music.mp3"
        );
        // Non-matching URI
        assert_eq!(
            strip_protocol_prefix("file:///home/user/test.txt", "rclone"),
            "file:///home/user/test.txt"
        );
    }

    #[test]
    fn test_strip_protocol_prefix_trimmed() {
        assert_eq!(
            strip_protocol_prefix_trimmed("rclone://localhost/my-remote/file.txt", "rclone"),
            "my-remote/file.txt"
        );
        assert_eq!(
            strip_protocol_prefix_trimmed(
                "http://audio-cover.localhost/local/foo.mp3",
                "audio-cover"
            ),
            "local/foo.mp3"
        );
        assert_eq!(
            strip_protocol_prefix_trimmed(
                "audio-cover://localhost/remote/my-remote/bar.mp3",
                "audio-cover"
            ),
            "remote/my-remote/bar.mp3"
        );
    }

    #[test]
    fn test_url_decode() {
        assert_eq!(url_decode("hello%20world"), "hello world");
        assert_eq!(url_decode("simple_path/file.txt"), "simple_path/file.txt");
        assert_eq!(url_decode("invalid%ZZ"), "invalid%ZZ");
    }

    #[test]
    fn test_decode_remote_name() {
        assert_eq!(decode_remote_name("my-drive"), "my-drive:");
        assert_eq!(decode_remote_name("my-drive:"), "my-drive:");
        assert_eq!(decode_remote_name("remote%20space"), "remote space:");
    }

    #[test]
    fn test_normalize_asset_path() {
        // Multi-slash normalization
        assert_eq!(
            normalize_asset_path("//sdcard/music/song.mp3".to_string()),
            "/sdcard/music/song.mp3"
        );
        assert_eq!(
            normalize_asset_path("///var/log/syslog".to_string()),
            "/var/log/syslog"
        );
        // Windows drive letter prefix
        assert_eq!(
            normalize_asset_path("/C:/Users/test/music.mp3".to_string()),
            "C:/Users/test/music.mp3"
        );
        assert_eq!(
            normalize_asset_path("/D:/folder/file.dat".to_string()),
            "D:/folder/file.dat"
        );
        // Standard Unix path untouched
        assert_eq!(
            normalize_asset_path("/home/user/file.txt".to_string()),
            "/home/user/file.txt"
        );
    }

    #[test]
    fn test_parse_byte_range() {
        assert_eq!(parse_byte_range("bytes=0-1024"), Some((0, Some(1024))));
        assert_eq!(parse_byte_range("bytes=500-"), Some((500, None)));
        assert_eq!(parse_byte_range("bytes=100-200"), Some((100, Some(200))));
        assert_eq!(parse_byte_range("invalid"), None);
        assert_eq!(parse_byte_range("bytes="), None);
        assert_eq!(parse_byte_range("bytes=-100"), None);
    }

    #[test]
    fn resolves_browser_ranges_and_rejects_unsatisfiable_offsets() {
        for (header, expected) in [
            ("bytes=0-", Some((0, 999))),
            ("bytes=500-", Some((500, 999))),
            ("bytes=0-1", Some((0, 1))),
            ("bytes=900-9999", Some((900, 999))),
            ("bytes=-100", Some((900, 999))),
            ("bytes=-9999", Some((0, 999))),
            ("bytes=9-1", None),
            ("bytes=0-1,4-5", None),
            ("bytes=0-1-2", None),
            ("bytes=0", None),
            ("bytes=+1-2", None),
            ("bytes=18446744073709551616-", None),
            ("items=0-1", None),
        ] {
            assert_eq!(
                resolve_byte_range(Some(header), 1000),
                Ok(expected),
                "{header}"
            );
        }
        for (header, total) in [
            ("bytes=1000-", 1000),
            ("bytes=-0", 1000),
            ("bytes=0-", 0),
            ("bytes=-1", 0),
        ] {
            assert_eq!(
                resolve_byte_range(Some(header), total),
                Err(StatusCode::RANGE_NOT_SATISFIABLE)
            );
        }
        assert_eq!(resolve_byte_range(None, 0), Ok(None));
    }

    #[test]
    fn test_classify_error_status() {
        assert_eq!(
            classify_error_status("file not found"),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            classify_error_status("Directory not found on remote"),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            classify_error_status("object not found"),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            classify_error_status("file is being used by another process"),
            StatusCode::LOCKED
        );
        assert_eq!(classify_error_status("database locked"), StatusCode::LOCKED);
        assert_eq!(classify_error_status("text file busy"), StatusCode::LOCKED);
        assert_eq!(
            classify_error_status("resource temporarily unavailable"),
            StatusCode::LOCKED
        );
        assert_eq!(
            classify_error_status("Access is denied"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            classify_error_status("permission denied"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            classify_error_status("read-only file system"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            classify_error_status("write-protected"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            classify_error_status("Path traversal denied"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            classify_error_status("unknown network failure"),
            StatusCode::INTERNAL_SERVER_ERROR
        );
    }

    #[test]
    fn test_sanitize_filename() {
        assert_eq!(
            sanitize_filename("valid-name_123.txt"),
            "valid-name_123.txt"
        );
        assert_eq!(
            sanitize_filename("file with spaces.mp3"),
            "file with spaces.mp3"
        );
        assert_eq!(
            sanitize_filename("file/with/slashes.txt"),
            "file_with_slashes.txt"
        );
        assert_eq!(sanitize_filename("../traversal.txt"), ".._traversal.txt");
        assert_eq!(sanitize_filename("türkçe_şubat.pdf"), "t_rk_e__ubat.pdf");
        assert_eq!(sanitize_filename("???"), "file");
        assert_eq!(sanitize_filename(""), "file");
    }

    #[test]
    fn test_content_disposition() {
        let inline = content_disposition(false, "song.mp3");
        assert_eq!(
            inline,
            "inline; filename=\"song.mp3\"; filename*=UTF-8''song.mp3"
        );

        let download = content_disposition(true, "song.mp3");
        assert_eq!(
            download,
            "attachment; filename=\"song.mp3\"; filename*=UTF-8''song.mp3"
        );

        let unicode = content_disposition(false, "müzik şubat.mp3");
        assert!(unicode.contains("filename=\"m_zik _ubat.mp3\""));
        assert!(unicode.contains("filename*=UTF-8''m%C3%BCzik%20%C5%9Fubat.mp3"));
    }
}
