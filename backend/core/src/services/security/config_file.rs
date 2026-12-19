//! The active backend's rclone config file as text, for the config editor.
//!
//! The file is encrypted and decrypted the way rclone does it (`fs/config/crypt.go`), and a new
//! version replaces the file only after rclone itself has read it: rclone keeps its old config
//! when it cannot load the file and writes that over the file on its next save.

use crate::context::AppHandle;
use crate::rclone::backend::routing_transport::RoutingTransport;
use crate::rclone::backend::{BackendManager, RcloneTransport};
use crate::rclone::endpoints::{config, fscache, operations};
use crate::utils::io::file_stream::{file_location, file_reader};
use base64::Engine;
use crypto_secretbox::aead::{Aead, AeadCore, KeyInit, OsRng};
use crypto_secretbox::{Key, Nonce, XSalsa20Poly1305};
use log::{info, warn};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::AsyncReadExt;

const ENCRYPTED_MARKER: &str = "RCLONE_ENCRYPT_V0:";
/// What rclone writes before the ciphertext.
const ENCRYPTED_HEADER: &str = "# Encrypted rclone configuration File\n\nRCLONE_ENCRYPT_V0:\n";
const NONCE_LEN: usize = 24;
/// Poly1305's tag, which secretbox puts before the ciphertext.
const TAG_LEN: usize = 16;

/// Two saves at once would each check the file against what they read and both pass.
static WRITE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigFileText {
    pub path: String,
    pub encrypted: bool,
    /// `None` until the password of an encrypted file is given.
    pub content: Option<String>,
    /// Names the file's bytes, so a save can tell that the file changed after it was read.
    pub revision: String,
}

/// A config file's bytes: its text, or the base64 ciphertext after rclone's marker.
#[derive(Debug, PartialEq)]
enum Stored<'a> {
    Plain(&'a [u8]),
    Encrypted(&'a [u8]),
}

/// Reads past blank and comment lines to the first other line, as rclone's `config.Decrypt`
/// does: the marker there means an encrypted file, anything else a plain one.
fn classify(data: &[u8]) -> Result<Stored<'_>, String> {
    match first_content(data) {
        Some((line, rest)) if line == ENCRYPTED_MARKER.as_bytes() => Ok(Stored::Encrypted(rest)),
        Some((line, _)) if line.starts_with(b"RCLONE_ENCRYPT_V") => Err(crate::localized_error!(
            "backendErrors.configEditor.unsupportedEncryption"
        )),
        _ => Ok(Stored::Plain(data)),
    }
}

/// The first line that is neither blank nor a comment (trimmed), and the bytes after it.
fn first_content(data: &[u8]) -> Option<(&[u8], &[u8])> {
    let mut rest = data;
    while !rest.is_empty() {
        let end = rest
            .iter()
            .position(|&b| b == b'\n')
            .map_or(rest.len(), |i| i + 1);
        let line = rest[..end].trim_ascii();
        rest = &rest[end..];
        if !(line.is_empty() || line.starts_with(b"#") || line.starts_with(b";")) {
            return Some((line, rest));
        }
    }
    None
}

/// rclone's key: SHA-256 of the password in NFKC form, inside its own brackets.
fn config_key(password: &str) -> Key {
    let password = icu_normalizer::ComposingNormalizerBorrowed::new_nfkc().normalize(password);
    let digest = Sha256::digest(format!("[{password}][rclone-config]").as_bytes());
    Key::clone_from_slice(digest.as_slice())
}

fn corrupt() -> String {
    crate::localized_error!("backendErrors.configEditor.corrupt")
}

fn decrypt(body: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let encoded: Vec<u8> = body
        .iter()
        .copied()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    let sealed = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| corrupt())?;
    if sealed.len() < NONCE_LEN + TAG_LEN {
        return Err(corrupt());
    }
    let (nonce, ciphertext) = sealed.split_at(NONCE_LEN);
    XSalsa20Poly1305::new(&config_key(password))
        .decrypt(Nonce::from_slice(nonce), ciphertext)
        .map_err(|_| crate::localized_error!("backendErrors.security.incorrectPassword"))
}

fn encrypt(plain: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let nonce = XSalsa20Poly1305::generate_nonce(&mut OsRng);
    let ciphertext = XSalsa20Poly1305::new(&config_key(password))
        .encrypt(&nonce, plain)
        .map_err(
            |e| crate::localized_error!("backendErrors.configEditor.writeFailed", "error" => e),
        )?;
    let mut sealed = nonce.to_vec();
    sealed.extend_from_slice(&ciphertext);
    let mut out = ENCRYPTED_HEADER.as_bytes().to_vec();
    out.extend_from_slice(
        base64::engine::general_purpose::STANDARD
            .encode(sealed)
            .as_bytes(),
    );
    Ok(out)
}

fn revision(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The text a config file holds, or `None` for an encrypted one without its password.
fn open(data: &[u8], password: Option<&str>) -> Result<(bool, Option<String>), String> {
    let (encrypted, plain) = match classify(data)? {
        Stored::Plain(text) => (false, text.to_vec()),
        Stored::Encrypted(body) => match password {
            Some(password) => (true, decrypt(body, password)?),
            None => return Ok((true, None)),
        },
    };
    let text = String::from_utf8(plain)
        .map_err(|_| crate::localized_error!("backendErrors.configEditor.notText"))?;
    Ok((encrypted, Some(text)))
}

/// The active backend's config file: on this machine for the Local backend, otherwise on the
/// machine its rclone runs on, which only that rclone can reach.
enum ConfigFile {
    Local(PathBuf),
    Daemon {
        path: String,
        transport: Arc<dyn RcloneTransport>,
    },
}

impl ConfigFile {
    async fn of_active_backend(app: &AppHandle) -> Result<Self, String> {
        let manager = app.state::<BackendManager>();
        if manager.is_active_local().await {
            let path = crate::rclone::queries::system::get_rclone_config_file(app.clone()).await?;
            // rclone writes through a link to the file it names.
            return Ok(Self::Local(std::fs::canonicalize(&path).unwrap_or(path)));
        }
        let transport = RoutingTransport::for_backend(app.clone(), manager.get_active().await);
        let path = daemon_config_path(&transport).await?;
        Ok(Self::Daemon { path, transport })
    }

    fn display_path(&self) -> String {
        match self {
            Self::Local(path) => path.to_string_lossy().into_owned(),
            Self::Daemon { path, .. } => path.clone(),
        }
    }

    async fn read(&self) -> Result<Vec<u8>, String> {
        match self {
            Self::Local(path) => read_bytes(path),
            Self::Daemon { path, transport } => {
                Ok(read_with_file_reads(transport.clone(), path, u64::MAX)
                    .await
                    .map_err(read_failed)?
                    .0)
            }
        }
    }

    /// A file holding `data` that rclone is asked to read before the config in use is touched:
    /// beside the Local file, so persisting it replaces the file; elsewhere in this machine's
    /// temp folder, for a backend whose file is replaced through its own rclone.
    fn stage(&self, data: &[u8]) -> Result<tempfile::NamedTempFile, String> {
        match self {
            Self::Local(path) => stage(path, data),
            Self::Daemon { .. } => {
                let failed = |e: std::io::Error| crate::localized_error!("backendErrors.configEditor.writeFailed", "error" => e);
                let mut file = tempfile::NamedTempFile::new().map_err(failed)?;
                file.write_all(data).map_err(failed)?;
                file.flush().map_err(failed)?;
                Ok(file)
            }
        }
    }

    /// Makes the staged `data` the config file.
    async fn commit(
        &self,
        app: &AppHandle,
        staged: tempfile::NamedTempFile,
        data: &[u8],
    ) -> Result<(), String> {
        match self {
            Self::Local(path) => staged.persist(path).map(|_| ()).map_err(|e| {
                crate::localized_error!("backendErrors.configEditor.writeFailed", "error" => e.error)
            }),
            Self::Daemon { path, .. } => upload(app, path, data).await,
        }
    }

    /// Writes `data` over the file as it is, which keeps its mode, owner and link (rclone's
    /// local backend opens the existing file; it has no call to change a mode).
    async fn replace(&self, app: &AppHandle, data: &[u8]) -> Result<(), String> {
        match self {
            Self::Local(path) => replace(path, data),
            Self::Daemon { path, .. } => upload(app, path, data).await,
        }
    }
}

/// Writes `data` to the file at `path` on the active backend's machine, through its rclone.
async fn upload(app: &AppHandle, path: &str, data: &[u8]) -> Result<(), String> {
    let (dir, name) = file_location("", path);
    // `copy_links`, as when reading: the config may be a link to a file.
    crate::rclone::commands::upload::upload_file(
        app.clone(),
        format!(":local,copy_links:{dir}"),
        String::new(),
        name.to_owned(),
        data.to_vec(),
    )
    .await
    .map(|_| ())
    .map_err(|e| crate::localized_error!("backendErrors.configEditor.writeFailed", "error" => e))
}

/// The config file a backend's rclone uses, on the machine it runs on.
async fn daemon_config_path(transport: &Arc<dyn RcloneTransport>) -> Result<String, String> {
    let paths = transport
        .rpc(config::PATHS, Some(&json!({})))
        .await
        .map_err(|e| read_failed(e.to_string()))?;
    paths["config"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| read_failed("config/paths".into()))
}

fn read_failed(error: String) -> String {
    crate::localized_error!("backendErrors.configEditor.readFailed", "error" => error)
}

/// The file's bytes; a file that does not exist yet is empty.
fn read_bytes(path: &Path) -> Result<Vec<u8>, String> {
    match std::fs::read(path) {
        Ok(data) => Ok(data),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => {
            Err(crate::localized_error!("backendErrors.configEditor.readFailed", "error" => e))
        }
    }
}

/// A file beside `path` holding `data`, which replaces `path` when persisted. It keeps the mode
/// and the group of the file it replaces, as rclone's own save does (`configfile.go`).
fn stage(path: &Path, data: &[u8]) -> Result<tempfile::NamedTempFile, String> {
    let failed = |e: std::io::Error| crate::localized_error!("backendErrors.configEditor.writeFailed", "error" => e);
    let directory = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(directory).map_err(failed)?;
    let mut file = tempfile::Builder::new()
        .prefix(".rclone-manager-")
        .suffix(".conf")
        .tempfile_in(directory)
        .map_err(failed)?;
    file.write_all(data).map_err(failed)?;
    #[cfg(unix)]
    if let Ok(old) = std::fs::metadata(path) {
        use std::os::unix::fs::{MetadataExt, fchown};
        if let Err(e) = file.as_file().set_permissions(old.permissions()) {
            warn!("Could not keep the mode of the config file: {e}");
        }
        // Only a member of the group may give it away, as with rclone.
        if let Err(e) = fchown(file.as_file(), None, Some(old.gid())) {
            log::debug!("Could not keep the group of the config file: {e}");
        }
    }
    file.as_file().sync_all().map_err(failed)?;
    Ok(file)
}

fn replace(path: &Path, data: &[u8]) -> Result<(), String> {
    stage(path, data)?.persist(path).map_err(
        |e| crate::localized_error!("backendErrors.configEditor.writeFailed", "error" => e.error),
    )?;
    Ok(())
}

/// What rclone says without its timestamp and the staged file's name, which the user never saw:
/// `2026/12/19 07:12:26 CRITICAL: Failed to load config file "<path>": <reason>`.
#[cfg(not(feature = "librclone"))]
fn rejection_reason(stderr: &str) -> &str {
    let stderr = stderr.trim();
    stderr
        .split_once("\": ")
        .map_or(stderr, |(_, reason)| reason)
}

/// What rclone reads from `file`, as `config/dump` gives it: the check that rclone accepts the
/// file before it replaces the one in use. What rclone accepts is accepted here, however odd: a
/// file holding only `[]` loads, while `[]` with keys is refused ("empty section name").
#[cfg(not(feature = "librclone"))]
async fn rclone_reads(
    app: &AppHandle,
    file: &Path,
    password: Option<&str>,
) -> Result<Value, String> {
    use crate::services::security::rclone_env::CONFIG_PASS_VAR;
    let mut command = crate::services::check_binaries::build_rclone_command(
        app,
        None,
        Some(file),
        Some(&["config", "dump", "--ask-password=false"]),
    );
    if let Some(password) = password {
        command.env(CONFIG_PASS_VAR, password);
    }
    let output = command.output().await.map_err(
        |e| crate::localized_error!("backendErrors.rclone.executionFailed", "error" => e),
    )?;
    if !output.status.success() {
        let error = String::from_utf8_lossy(&output.stderr);
        return Err(
            crate::localized_error!("backendErrors.configEditor.rejected", "error" => rejection_reason(&error)),
        );
    }
    serde_json::from_slice(&output.stdout)
        .map_err(|e| crate::localized_error!("backendErrors.configEditor.rejected", "error" => e))
}

/// What rclone reads from `file`, as `config/dump` gives it; the in-process rclone reads it
/// without touching the config in use (`config/checkfile`, librclone_patches).
#[cfg(feature = "librclone")]
async fn rclone_reads(
    app: &AppHandle,
    file: &Path,
    password: Option<&str>,
) -> Result<Value, String> {
    let payload = serde_json::json!({ "path": file, "password": password.unwrap_or_default() });
    app.state::<crate::utils::types::state::RcloneState>()
        .transport
        .rpc("config/checkfile", Some(&payload))
        .await
        .map_err(|e| {
            // rclone's own reason, without the endpoint and status around it.
            let reason = match e {
                crate::rclone::backend::BackendError::Rpc { message, .. } => message,
                other => other.to_string(),
            };
            crate::localized_error!("backendErrors.configEditor.rejected", "error" => reason)
        })
}

/// Whether rclone still holds the old config after the file was replaced: what it reports is not
/// what the new file holds, and it is what it reported before. A rclone that does not answer
/// tells nothing.
fn kept_old_config(before: Option<&Value>, after: Option<&Value>, expected: &Value) -> bool {
    after.is_some_and(|after| after != expected && Some(after) == before)
}

pub async fn read_rclone_config_file(
    app: AppHandle,
    password: Option<String>,
) -> Result<ConfigFileText, String> {
    let file = ConfigFile::of_active_backend(&app).await?;
    let data = file.read().await?;
    let (encrypted, content) = open(&data, password.as_deref())?;
    Ok(ConfigFileText {
        path: file.display_path(),
        encrypted,
        content,
        revision: revision(&data),
    })
}

/// Writes `content` to the config file, encrypted with `password` when the file is, and
/// returns the new revision. `revision` is the one the content was edited from.
pub async fn write_rclone_config_file(
    app: AppHandle,
    content: String,
    password: Option<String>,
    revision: String,
) -> Result<String, String> {
    let _guard = WRITE_LOCK.lock().await;
    let file = ConfigFile::of_active_backend(&app).await?;
    let current = file.read().await?;
    if self::revision(&current) != revision {
        return Err(crate::localized_error!(
            "backendErrors.configEditor.changedOnDisk"
        ));
    }
    // The same password, which rclone holds as its key: another would leave rclone unable to
    // read the file, keeping the old remotes and writing them back.
    let encrypted = match open(&current, password.as_deref())? {
        (true, None) => {
            return Err(crate::localized_error!(
                "backendErrors.security.incorrectPassword"
            ));
        }
        (encrypted, _) => encrypted,
    };
    let data = match (encrypted, password.as_deref()) {
        (true, Some(password)) => encrypt(content.as_bytes(), password)?,
        _ => content.into_bytes(),
    };

    let staged = file.stage(&data)?;
    let expected = rclone_reads(&app, staged.path(), password.as_deref()).await?;

    let manager = app.state::<BackendManager>();
    let backend = manager.get_active().await;
    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let before = transport.rpc(config::DUMP, None).await.ok();
    file.commit(&app, staged, &data).await?;

    // rclone notices the new file (its time or size) the next time it reads the config.
    let after = transport.rpc(config::DUMP, None).await.ok();
    if kept_old_config(before.as_ref(), after.as_ref(), &expected) {
        warn!("rclone kept the old config after the editor saved; putting the old file back");
        file.replace(&app, &current).await?;
        let _ = transport.rpc(config::DUMP, None).await;
        return Err(crate::localized_error!(
            "backendErrors.configEditor.notReloaded"
        ));
    }
    info!("Saved the rclone config file from the editor");

    // Remotes opened from the old definitions stay in rclone's cache until they are cleared.
    if let Err(e) = transport.rpc(fscache::CLEAR, None).await {
        warn!("Failed to clear the fs cache after editing the config: {e}");
    }
    if let Err(e) = manager
        .remote_cache()
        .await
        .refresh_remotes_and_configs(app.clone(), &backend)
        .await
    {
        warn!("Failed to refresh remotes after editing the config: {e}");
    }
    Ok(self::revision(&data))
}

/// Whether a backend's config file is encrypted, and whether its stored password opens it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigEncryption {
    pub encrypted: bool,
    /// `None` when the file is not encrypted or no password is stored for the backend.
    pub password_works: Option<bool>,
}

fn encryption(data: &[u8], password: Option<&str>) -> Result<ConfigEncryption, String> {
    Ok(match classify(data)? {
        Stored::Plain(_) => ConfigEncryption {
            encrypted: false,
            password_works: None,
        },
        Stored::Encrypted(body) => ConfigEncryption {
            encrypted: true,
            password_works: password.map(|password| decrypt(body, password).is_ok()),
        },
    })
}

/// The first `limit` bytes of a file on the machine a backend's rclone runs on, and the file's
/// size. `operations/stat` asks for no MIME type, which would cost a read of the file; the bytes
/// come through `file_reader` (one HTTP stream, or `operations/getfile` in chunks
/// under its 2 MiB limit). A missing file is an empty one: rclone starts without a config.
async fn read_with_file_reads(
    transport: Arc<dyn RcloneTransport>,
    path: &str,
    limit: u64,
) -> Result<(Vec<u8>, u64), String> {
    let (dir, file) = file_location("", path);
    // `copy_links`: rclone's local backend takes a symlink for a directory (`os.Lstat`), so
    // `operations/getfile` fails on a config that is a link to a file, which rclone itself reads.
    let fs = format!(":local,copy_links:{dir}");
    let stat = transport
        .rpc(
            operations::STAT,
            Some(&json!({
                "fs": fs,
                "remote": file,
                "opt": { "noModTime": true, "noMimeType": true },
            })),
        )
        .await
        .map_err(|e| e.to_string())?;
    let item = &stat["item"];
    if item.is_null() {
        return Ok((Vec::new(), 0));
    }
    let size = item["Size"]
        .as_u64()
        .ok_or_else(|| "file size unavailable".to_owned())?;
    let mut data = Vec::new();
    file_reader(transport, fs, file.to_owned(), 0, size.min(limit), None)
        .read_to_end(&mut data)
        .await
        .map_err(|e| e.to_string())?;
    Ok((data, size))
}

/// Enough of a config file to tell whether it is encrypted, and whether a stored password opens
/// it: the first lines are read, and the rest only when the answer needs it (a file with nothing
/// but comments in its first lines, or an encrypted one to try the password on).
async fn read_to_classify(
    transport: Arc<dyn RcloneTransport>,
    path: &str,
    has_password: bool,
) -> Result<Vec<u8>, String> {
    let (mut data, size) = read_with_file_reads(transport.clone(), path, CLASSIFY_BYTES).await?;
    if data.len() as u64 == size {
        return Ok(data);
    }
    // Whole lines only: a cut inside the marker line must not read as another version.
    data.truncate(data.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1));
    match first_content(&data) {
        Some((line, _)) if line != ENCRYPTED_MARKER.as_bytes() || !has_password => Ok(data),
        _ => Ok(read_with_file_reads(transport, path, size).await?.0),
    }
}

/// How much of a config file is read before its first line is known.
const CLASSIFY_BYTES: u64 = 64 * 1024;

/// Reads a backend's config file through its own rclone (`operations/getfile`), so a remote
/// backend's file is read on the machine that rclone runs on. Only a backend that answers can
/// tell; the stored password is tried here, not sent to rclone.
pub async fn get_backend_config_encryption(
    app: AppHandle,
    name: String,
) -> Result<ConfigEncryption, String> {
    let backend =
        app.state::<BackendManager>().get(&name).await.ok_or_else(
            || crate::localized_error!("backendErrors.backend.notFound", "name" => name),
        )?;
    let transport = RoutingTransport::for_backend(app.clone(), backend.clone());
    let path = daemon_config_path(&transport).await?;

    encryption_of_read(
        read_to_classify(transport, &path, backend.config_password.is_some()).await,
        backend.config_password.as_deref(),
    )
}

/// What rclone answers to every file call while its config is encrypted and it holds no password.
const CONFIG_LOCKED: &str = "unable to decrypt configuration";

/// The state of a backend's config file from what reading it gave. A rclone that is locked
/// cannot read any file, but its answer says the file is encrypted.
fn encryption_of_read(
    read: Result<Vec<u8>, String>,
    password: Option<&str>,
) -> Result<ConfigEncryption, String> {
    match read {
        Ok(data) => encryption(&data, password),
        Err(e) if e.contains(CONFIG_LOCKED) => Ok(ConfigEncryption {
            encrypted: true,
            password_works: None,
        }),
        Err(e) => {
            Err(crate::localized_error!("backendErrors.configEditor.readFailed", "error" => e))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// rclone's own test file (`fs/config/testdata/encrypted.conf`), password `asdf`.
    const RCLONE_ENCRYPTED: &str = "# Encrypted rclone configuration File

RCLONE_ENCRYPT_V0:
b5Uk6mE3cUn5Wb8xiWYnVBAxXUirAaEG1PO/GIDiO9274AO+Yj790BwJA4d2y7lNkmHt4nJwIsoueFvUYmm7RDyzER8IA3XOCrjzl3OUcczZqcplk5JfBdhxMZpt1aGYWUdle1IgO/kAFne6sLD6IuxPySEb
";

    #[test]
    fn decrypts_a_file_rclone_encrypted() {
        let (encrypted, text) = open(RCLONE_ENCRYPTED.as_bytes(), Some("asdf")).unwrap();
        assert!(encrypted);
        let text = text.unwrap();
        assert!(text.contains("[nounc]"), "{text}");
        assert!(text.contains("[unc]"), "{text}");
    }

    #[test]
    fn a_wrong_password_is_refused() {
        let error = open(RCLONE_ENCRYPTED.as_bytes(), Some("asdF")).unwrap_err();
        assert!(error.contains("incorrectPassword"), "{error}");
    }

    #[test]
    fn an_encrypted_file_without_a_password_has_no_text() {
        assert_eq!(
            open(RCLONE_ENCRYPTED.as_bytes(), None).unwrap(),
            (true, None)
        );
    }

    #[test]
    fn encrypting_writes_rclones_header_and_reads_back() {
        let text = "[drive]\ntype = drive\ntoken = {\"a\":\"ü\"}\n";
        let data = encrypt(text.as_bytes(), "pässword").unwrap();
        assert!(data.starts_with(ENCRYPTED_HEADER.as_bytes()));
        assert_eq!(
            open(&data, Some("pässword")).unwrap(),
            (true, Some(text.to_owned()))
        );
        // A fresh nonce each time.
        assert_ne!(data, encrypt(text.as_bytes(), "pässword").unwrap());
    }

    #[test]
    fn the_password_is_compared_in_nfkc_form() {
        let data = encrypt(b"[a]\ntype = local\n", "e\u{301}").unwrap();
        assert!(open(&data, Some("\u{e9}")).is_ok());
    }

    #[test]
    fn plain_files_and_comments_before_the_marker() {
        assert_eq!(classify(b"").unwrap(), Stored::Plain(b""));
        let plain = b"# comment\n\n[a]\ntype = local\n";
        assert_eq!(classify(plain).unwrap(), Stored::Plain(plain));
        let encrypted = b"; note\r\n  \r\nRCLONE_ENCRYPT_V0:\r\nQUJD\r\n";
        assert_eq!(classify(encrypted).unwrap(), Stored::Encrypted(b"QUJD\r\n"));
        assert!(classify(b"RCLONE_ENCRYPT_V1:\nabc").is_err());
    }

    #[test]
    fn short_or_broken_ciphertext_is_corrupt() {
        let short = format!("{ENCRYPTED_MARKER}\nQUJD\n");
        assert!(
            open(short.as_bytes(), Some("x"))
                .unwrap_err()
                .contains("corrupt")
        );
        let broken = format!("{ENCRYPTED_MARKER}\n***\n");
        assert!(
            open(broken.as_bytes(), Some("x"))
                .unwrap_err()
                .contains("corrupt")
        );
    }

    #[test]
    fn text_must_be_utf8() {
        assert!(
            open(b"[a]\ntype = \xff\n", None)
                .unwrap_err()
                .contains("notText")
        );
    }

    #[test]
    fn replace_swaps_the_whole_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("rclone.conf");
        replace(&path, b"one").unwrap();
        replace(&path, b"two").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"two");
        assert_eq!(read_bytes(&directory.path().join("missing")).unwrap(), b"");
        // Nothing staged is left behind.
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn replace_keeps_the_mode_of_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("rclone.conf");
        std::fs::write(&path, b"one").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o640)).unwrap();
        replace(&path, b"two").unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o640);
        // A file that does not exist yet gets the staged file's own 0600.
        let created = directory.path().join("new.conf");
        replace(&created, b"one").unwrap();
        let mode = std::fs::metadata(&created).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn the_old_config_is_kept_only_when_rclone_answers_with_what_it_had() {
        let old = json!({ "a": { "type": "local" } });
        let new = json!({ "b": { "type": "local" } });
        // Reloaded.
        assert!(!kept_old_config(Some(&old), Some(&new), &new));
        // Still the old remotes although the file holds the new ones.
        assert!(kept_old_config(Some(&old), Some(&old), &new));
        // A change that does not show (a comment) is not a failure to reload.
        assert!(!kept_old_config(Some(&old), Some(&old), &old));
        // rclone did not answer before or after.
        assert!(!kept_old_config(Some(&old), None, &new));
        assert!(!kept_old_config(None, Some(&old), &new));
    }

    #[cfg(not(feature = "librclone"))]
    #[test]
    fn the_rejection_keeps_only_rclones_reason() {
        let stderr = "2026/12/19 07:12:26 CRITICAL: Failed to load config file \"/c/.rclone-manager-x.conf\": could not parse line: stray line\n";
        assert_eq!(rejection_reason(stderr), "could not parse line: stray line");
        assert_eq!(rejection_reason(" something else \n"), "something else");
    }

    /// A daemon's file: `operations/stat` and the ranged reads of `operations/getfile`. `served`
    /// counts the bytes it sent, `size` overrides what `stat` says (rclone says -1 when unknown).
    struct Daemon {
        data: Option<Vec<u8>>,
        size: Option<i64>,
        served: std::sync::atomic::AtomicU64,
    }

    impl Daemon {
        fn new(data: Option<Vec<u8>>) -> Arc<Self> {
            Arc::new(Self {
                data,
                size: None,
                served: 0.into(),
            })
        }
        fn served(&self) -> u64 {
            self.served.load(std::sync::atomic::Ordering::SeqCst)
        }
    }

    #[async_trait::async_trait]
    impl RcloneTransport for Daemon {
        async fn kind(&self) -> crate::rclone::backend::transport::TransportKind {
            crate::rclone::backend::transport::TransportKind::HttpDaemon
        }
        async fn rpc(
            &self,
            endpoint: &str,
            payload: Option<&Value>,
        ) -> Result<Value, crate::rclone::backend::BackendError> {
            assert_eq!(endpoint, operations::STAT);
            assert!(
                payload.unwrap()["fs"]
                    .as_str()
                    .unwrap()
                    .starts_with(":local,copy_links:")
            );
            let opt = &payload.unwrap()["opt"];
            // Both this module's stat and `file_reader`'s own skip the MIME type.
            assert_eq!(opt["noMimeType"], true);
            Ok(match &self.data {
                Some(data) => {
                    json!({ "item": { "Size": self.size.unwrap_or(data.len() as i64) } })
                }
                None => json!({ "item": null }),
            })
        }
        async fn read_file(
            &self,
            remote: &str,
            path: &str,
            range: Option<(u64, Option<u64>)>,
        ) -> Result<
            Box<dyn tokio::io::AsyncRead + Unpin + Send>,
            crate::rclone::backend::BackendError,
        > {
            assert!(remote.starts_with(":local,copy_links:"), "{remote}");
            assert!(!path.contains(['/', '\\']), "{path}");
            let data = self.data.clone().unwrap();
            let (start, end) = range.unwrap();
            // getfile refuses more than its limit in one answer.
            let end = end.unwrap().min(data.len() as u64 - 1);
            assert!(end - start < 2 * 1024 * 1024);
            let chunk = data[start as usize..=end as usize].to_vec();
            self.served
                .fetch_add(chunk.len() as u64, std::sync::atomic::Ordering::SeqCst);
            Ok(Box::new(std::io::Cursor::new(chunk)))
        }
    }

    const MIB: usize = 1024 * 1024;

    #[tokio::test]
    async fn a_daemons_config_file_is_read_in_chunks_whatever_its_size() {
        for length in [0, 1, 2 * MIB, 2 * MIB + 1, 5 * MIB + 17] {
            let data: Vec<u8> = (0..length).map(|n| (n % 251) as u8).collect();
            let (read, size) =
                read_with_file_reads(Daemon::new(Some(data.clone())), "/c/rclone.conf", u64::MAX)
                    .await
                    .unwrap();
            assert_eq!((read, size), (data, length as u64), "{length} bytes");
        }
        // A daemon without the file reads as an empty config.
        let (read, size) = read_with_file_reads(Daemon::new(None), "C:\\rclone\\rclone.conf", 10)
            .await
            .unwrap();
        assert!(read.is_empty());
        assert_eq!(size, 0);
    }

    #[tokio::test]
    async fn a_backends_file_is_read_through_its_rclone_and_staged_here() {
        let data = b"[a]\ntype = local\n".to_vec();
        let file = ConfigFile::Daemon {
            path: "/srv/rclone/rclone.conf".into(),
            transport: Daemon::new(Some(data.clone())),
        };
        assert_eq!(file.display_path(), "/srv/rclone/rclone.conf");
        assert_eq!(file.read().await.unwrap(), data);
        // The file to check goes to this machine's temp folder, never beside the remote path.
        let staged = file.stage(b"[b]\n").unwrap();
        assert_eq!(std::fs::read(staged.path()).unwrap(), b"[b]\n");
        assert!(!staged.path().starts_with("/srv"));
        // A backend whose rclone has no file yet starts empty.
        let missing = ConfigFile::Daemon {
            path: "C:\\rclone\\rclone.conf".into(),
            transport: Daemon::new(None),
        };
        assert!(missing.read().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn only_the_limit_is_read_and_the_size_is_still_reported() {
        let data = vec![b'x'; 3 * MIB];
        for limit in [
            0,
            1,
            4096,
            2 * MIB as u64,
            3 * MIB as u64 - 1,
            3 * MIB as u64,
            u64::MAX,
        ] {
            let daemon = Daemon::new(Some(data.clone()));
            let (read, size) = read_with_file_reads(daemon.clone(), "/c/rclone.conf", limit)
                .await
                .unwrap();
            let expected = limit.min(data.len() as u64);
            assert_eq!(read.len() as u64, expected, "limit {limit}");
            assert_eq!(size, data.len() as u64);
            assert_eq!(daemon.served(), expected, "limit {limit}");
        }
    }

    #[tokio::test]
    async fn an_unknown_or_lying_size_is_an_error_and_not_a_hang_or_a_panic() {
        let data = b"[a]\ntype = local\n".to_vec();
        // rclone answers -1 when it does not know the size.
        let unknown = Arc::new(Daemon {
            data: Some(data.clone()),
            size: Some(-1),
            served: 0.into(),
        });
        let error = read_with_file_reads(unknown, "/c/rclone.conf", 100)
            .await
            .unwrap_err();
        assert!(error.contains("size unavailable"), "{error}");
        // A file that shrank after `stat`: the short answer is an error, not a half config.
        let shrunk = Arc::new(Daemon {
            data: Some(data.clone()),
            size: Some(data.len() as i64 + 50),
            served: 0.into(),
        });
        assert!(
            read_with_file_reads(shrunk, "/c/rclone.conf", u64::MAX)
                .await
                .is_err()
        );
    }

    /// What `read_to_classify` served and what it made of it, for a file and a stored password.
    async fn classified(data: &[u8], password: Option<&str>) -> (u64, ConfigEncryption) {
        let daemon = Daemon::new(Some(data.to_vec()));
        let read = read_to_classify(daemon.clone(), "/c/rclone.conf", password.is_some()).await;
        (daemon.served(), encryption_of_read(read, password).unwrap())
    }

    #[tokio::test]
    async fn the_encryption_check_reads_no_more_than_it_needs() {
        let head = CLASSIFY_BYTES as usize;
        let plain_state = || ConfigEncryption {
            encrypted: false,
            password_works: None,
        };
        let state = |password_works| ConfigEncryption {
            encrypted: true,
            password_works,
        };

        // A plain file of any size: its first 64 KiB.
        let mut plain = b"[a]\ntype = local\n".to_vec();
        plain.extend(vec![b'#'; 3 * MIB]);
        assert_eq!(
            classified(&plain, Some("pw")).await,
            (CLASSIFY_BYTES, plain_state())
        );

        // A big encrypted file without a stored password: the same, the body is not needed.
        let body = "QUJD".repeat(MIB);
        let encrypted = format!("{ENCRYPTED_MARKER}\n{body}\n").into_bytes();
        assert_eq!(
            classified(&encrypted, None).await,
            (CLASSIFY_BYTES, state(None))
        );

        // With a stored password the body is read, and the password tried on it.
        let file = encrypt(b"[a]\ntype = local\n", "pw").unwrap();
        let (served, result) = classified(&file, Some("pw")).await;
        assert_eq!((served, result), (file.len() as u64, state(Some(true))));
        assert_eq!(classified(&file, Some("no")).await.1, state(Some(false)));

        // The marker line straddles the cut: it is not read as another version.
        for pad in [head - 25, head - 19, head - 18, head - 17, head - 1, head] {
            let mut file = vec![b'#'; pad.saturating_sub(1)];
            file.push(b'\n');
            file.extend(format!("{ENCRYPTED_MARKER}\nQUJD\n").into_bytes());
            file.extend(vec![b'z'; 100]);
            assert_eq!(
                classified(&file, None).await.1,
                state(None),
                "marker near byte {pad}"
            );
        }

        // More than 64 KiB of comments before the first line: the whole file decides (the head
        // is read twice, which is all the cost).
        let mut late = b"# note\n".repeat(20_000);
        late.extend(format!("{ENCRYPTED_MARKER}\nQUJD\n").into_bytes());
        assert!(late.len() > head);
        assert_eq!(
            classified(&late, None).await,
            (late.len() as u64 + CLASSIFY_BYTES, state(None))
        );
        let mut late_plain = b"; note\r\n".repeat(20_000);
        late_plain.extend(b"[a]\r\ntype = local\r\n");
        assert_eq!(classified(&late_plain, None).await.1, plain_state());
        // Nothing but comments and blank lines, without a newline at the end.
        let mut only = b"# x\n\n   \n".repeat(20_000);
        only.extend(b"# last");
        assert_eq!(
            classified(&only, Some("pw")).await,
            (only.len() as u64 + CLASSIFY_BYTES, plain_state())
        );

        // One line longer than the head: no newline to cut at, so the whole file is read.
        let mut long = vec![b'a'; head + 10];
        long.extend(b"\n[a]\n");
        assert_eq!(classified(&long, None).await.1, plain_state());

        // A version rclone does not know, past the head or not, is still reported.
        for pad in [0, head] {
            let mut file = b"#".repeat(pad);
            file.extend(b"\nRCLONE_ENCRYPT_V9:\nQUJD\n");
            let daemon = Daemon::new(Some(file));
            let read = read_to_classify(daemon, "/c/rclone.conf", true).await;
            let error = encryption_of_read(read, None).unwrap_err();
            assert!(error.contains("unsupportedEncryption"), "{error}");
        }

        // The marker with CRLF and spaces is the marker; in lower case it is not.
        let spaced = format!("  {ENCRYPTED_MARKER}  \r\nQUJD\r\n");
        assert_eq!(classified(spaced.as_bytes(), None).await.1, state(None));
        let lower = ENCRYPTED_MARKER.to_lowercase();
        assert_eq!(
            classified(format!("{lower}\nQUJD\n").as_bytes(), None)
                .await
                .1,
            plain_state()
        );

        // Empty, a lone newline, binary and a NUL byte are plain files.
        for data in [&b""[..], b"\n", b"\0\x01\xff\xfe", b"[a]\0\ntype"] {
            assert_eq!(classified(data, Some("pw")).await.1, plain_state());
        }
    }

    #[test]
    fn a_locked_rclone_means_an_encrypted_file_and_other_failures_stay_failures() {
        let locked = "rclone RPC failed: operations/stat -> HTTP 500: panic received: fatal error: Failed to load config file \"/c\": unable to decrypt configuration and not allowed to ask for password";
        assert_eq!(
            encryption_of_read(Err(locked.into()), Some("pw")).unwrap(),
            ConfigEncryption {
                encrypted: true,
                password_works: None
            }
        );
        let error = encryption_of_read(Err("connection refused".into()), None).unwrap_err();
        assert!(error.contains("readFailed"), "{error}");
        let plain = encryption_of_read(Ok(b"[a]\ntype = local\n".to_vec()), Some("pw")).unwrap();
        assert!(!plain.encrypted);
    }

    #[test]
    fn revisions_name_the_bytes() {
        assert_eq!(revision(b"a"), revision(b"a"));
        assert_ne!(revision(b"a"), revision(b"b"));
        assert_eq!(revision(b"").len(), 64);
    }

    #[test]
    fn encryption_reports_the_file_and_whether_the_stored_password_opens_it() {
        let plain = ConfigEncryption {
            encrypted: false,
            password_works: None,
        };
        assert_eq!(encryption(b"", Some("asdf")).unwrap(), plain);
        assert_eq!(encryption(b"[a]\ntype = local\n", None).unwrap(), plain);

        let file = RCLONE_ENCRYPTED.as_bytes();
        let state = |password_works| ConfigEncryption {
            encrypted: true,
            password_works,
        };
        assert_eq!(encryption(file, None).unwrap(), state(None));
        assert_eq!(encryption(file, Some("asdf")).unwrap(), state(Some(true)));
        assert_eq!(encryption(file, Some("wrong")).unwrap(), state(Some(false)));
        // A file we encrypted reads back with its own password only.
        let ours = encrypt(b"[a]\n", "pässword").unwrap();
        assert_eq!(
            encryption(&ours, Some("pässword")).unwrap(),
            state(Some(true))
        );
        assert_eq!(
            encryption(&ours, Some("password")).unwrap(),
            state(Some(false))
        );
        assert!(encryption(b"RCLONE_ENCRYPT_V1:\nxx", None).is_err());
    }
}
