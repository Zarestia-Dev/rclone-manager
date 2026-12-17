//! librclone FFI bindings.
//!
//! This module is only compiled under `#[cfg(feature = "librclone")]`.
//! It provides Rust bindings to the four C symbols that librclone exports
//! (built from `rclone/librclone/`):
//!
//! - `RcloneInitialize()` — initialize rclone logging, config storage and accounting.
//! - `RcloneFinalize()` — request Go garbage collection (does not stop jobs).
//! - `RcloneRpc(input: *const c_char, output: *mut *mut c_char) -> c_int` —
//!   execute an rc call. `input` is JSON with `_path` set to the endpoint.
//!   Returns HTTP-equivalent status (200 = success). Caller frees `output`
//!   with `RcloneFreeString`.
//! - `RcloneFreeString(s: *mut c_char)` — free a string from `RcloneRpc`.
//!
//! # Thread safety
//!
//! Ordinary RPC calls may run concurrently. A library lock excludes synchronous
//! RPCs during initialization, finalization and config/cache path changes.
//! It does not synchronize background Go jobs or direct VFS handle operations.
//! Async callers use `crate::utils::spawn_blocking` because the C-to-Go boundary
//! blocks the calling OS thread.
//!
//! # Memory management
//!
//! `RcloneRpc` allocates the output string with Go's `C.CString`. The caller
//! MUST free it with `RcloneFreeString` (which calls Go's `C.free`). Leaking
//! it is safe in the sense that Go's allocator won't corrupt, but it wastes
//! memory. Our `rpc()` helper always frees the string, even on error paths.
//!
//! # Build requirements
//!
//! This module requires `librclone.a` (static archive) to be present at
//! `backend/core/librclone/<target-triple>/librclone.a`. The `build.rs` script
//! links it. See `scripts/build-librclone.sh` for how to produce the archive.

use parking_lot::RwLock;
use std::ffi::{CStr, CString};
use std::io::{self, Write};
use std::os::raw::{c_char, c_int};
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::rclone::backend::BackendError;

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct RcloneRpcResult {
    pub output: *mut c_char,
    pub status: c_int,
}

unsafe extern "C" {
    fn RcloneInitialize();
    fn RcloneFinalize();
    #[link_name = "RcloneRPC"]
    fn RcloneRpc(method: *const c_char, input: *const c_char) -> RcloneRpcResult;
    fn RcloneFreeString(s: *mut c_char);
    fn RcloneSyncEnv(key: *const c_char);
}

/// Sync a single environment variable from C to Go.
fn sync_env(key: &str) {
    if let Ok(c_key) = CString::new(key) {
        unsafe { RcloneSyncEnv(c_key.as_ptr()) };
    }
}

#[derive(Default)]
struct LibraryState {
    initialized: bool,
    paths_configured: bool,
}

static LIBRARY: RwLock<LibraryState> = RwLock::new(LibraryState {
    initialized: false,
    paths_configured: false,
});

impl LibraryState {
    // The write lock publishes readiness only after all initialization finishes.
    #[allow(clippy::disallowed_methods)]
    fn initialize(&mut self) {
        if self.initialized {
            return;
        }
        log::info!("Initializing librclone (RcloneInitialize)");
        unsafe {
            std::env::set_var("RCLONE_ASK_PASSWORD", "false");
        }
        sync_env("RCLONE_ASK_PASSWORD");
        unsafe { RcloneInitialize() };
        self.initialized = true;
    }

    fn ready(&self) -> Result<(), BackendError> {
        if self.initialized && self.paths_configured {
            Ok(())
        } else {
            Err(BackendError::NotConnected(
                "librclone startup is incomplete".into(),
            ))
        }
    }
}

/// Initialize the library and set default paths once, shared by Tauri and SAF.
/// A file chosen later with [`use_config_file`] survives later SAF lookups and restarts.
pub fn configure_default_paths(config: &Path, cache: &Path) -> Result<(), BackendError> {
    if is_configured() {
        return Ok(());
    }
    let mut state = LIBRARY.write();
    state.initialize();
    if state.paths_configured {
        return Ok(());
    }
    rpc_initialized(&serde_json::json!({"_path": "config/setpath", "path": config}))?;
    rpc_initialized(&serde_json::json!({"_path": "config/setcachedir", "path": cache}))?;
    state.paths_configured = true;
    log::info!(
        "Configured librclone paths: config={}, cache={}",
        config.display(),
        cache.display()
    );
    Ok(())
}

/// Holds the config file the Local backend chose instead of the app's own `rclone.conf`.
/// The documents provider can start librclone while the app is closed, before the settings
/// (perhaps in a locked vault) can be read, so the choice is also kept here in plain text.
const CONFIG_CHOICE: &str = "rclone-config-path";
/// The app's own config file, in the app data.
const APP_CONFIG: &str = "rclone.conf";

/// Whether librclone has its paths, so [`configure_default_paths`] has nothing left to do.
#[must_use]
pub fn is_configured() -> bool {
    LIBRARY.read().ready().is_ok()
}

/// The config file the Local backend chose, which is not the app's own `rclone.conf`.
#[must_use]
pub fn config_choice(data_dir: &Path) -> Option<PathBuf> {
    std::fs::read_to_string(data_dir.join(CONFIG_CHOICE))
        .ok()
        .filter(|chosen| !chosen.is_empty())
        .map(PathBuf::from)
}

/// The config file librclone opens for the app data in `data_dir`: the Local backend's
/// choice, or the app's own `rclone.conf` while the chosen one cannot be opened.
#[must_use]
pub fn config_file(data_dir: &Path) -> PathBuf {
    let _state = LIBRARY.read();
    let app_config = data_dir.join(APP_CONFIG);
    let Some(chosen) = config_choice(data_dir) else {
        return app_config;
    };
    match openable(&chosen) {
        Ok(()) => chosen,
        Err(error) => {
            log::warn!("{error}; using {} instead", app_config.display());
            app_config
        }
    }
}

/// Switches librclone to `chosen` (`None`: the app's own file) and keeps the choice for the
/// next start, which reads it with [`config_file`]. The result says whether the live path changed.
pub fn use_config_file(data_dir: &Path, chosen: Option<&Path>) -> Result<bool, BackendError> {
    let path =
        std::path::absolute(chosen.map_or_else(|| data_dir.join(APP_CONFIG), Path::to_path_buf))
            .map_err(|error| BackendError::Other(error.to_string()))?;
    openable(&path)?;
    let state = LIBRARY.write();
    state.ready()?;
    let choice = data_dir.join(CONFIG_CHOICE);
    let save_error =
        |error| BackendError::Other(format!("Cannot save the config file choice: {error}"));
    let previous = match std::fs::read(&choice) {
        Ok(bytes) => Some(bytes),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(save_error(error)),
    };
    let selection = chosen.map(|_| path.to_string_lossy());
    let selection = selection.as_deref().map(str::as_bytes);
    let save_choice = previous.as_deref() != selection;
    if save_choice {
        write_config_choice(&choice, selection).map_err(save_error)?;
    }
    // Keep the previous choice if librclone refuses to switch (for example, a SAF write is busy).
    match rpc_initialized(&serde_json::json!({"_path": "config/usefile", "path": path})) {
        Ok(result) => {
            let changed = result["changed"] == true;
            if changed {
                log::info!("librclone config file: {}", path.display());
            }
            Ok(changed)
        }
        Err(error) => {
            if save_choice && let Err(rollback) = write_config_choice(&choice, previous.as_deref())
            {
                return Err(BackendError::Other(format!(
                    "{error}; failed to restore the config file choice: {rollback}"
                )));
            }
            Err(error)
        }
    }
}

fn write_config_choice(choice: &Path, contents: Option<&[u8]>) -> io::Result<()> {
    if let Some(contents) = contents {
        let mut file =
            tempfile::NamedTempFile::new_in(choice.parent().expect("choice in data dir"))?;
        file.write_all(contents)?;
        file.persist(choice).map_err(|error| error.error)?;
    } else if let Err(error) = std::fs::remove_file(choice)
        && error.kind() != io::ErrorKind::NotFound
    {
        return Err(error);
    }
    Ok(())
}

/// A config file rclone can load: one it can open, or one that does not exist yet (it starts
/// empty). rclone ends the whole process when its config file exists but cannot be read
/// (`config.LoadedData` calls `fs.Fatalf`), which in librclone is the app itself.
pub fn openable(path: &Path) -> Result<(), BackendError> {
    let error = match std::fs::File::open(path).and_then(|file| file.metadata()) {
        Ok(metadata) if metadata.is_dir() => "it is a folder".to_string(),
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => error.to_string(),
    };
    Err(BackendError::Other(format!(
        "Cannot open the config file {}: {error}",
        path.display()
    )))
}

/// Request Go garbage collection after application-owned jobs/services stop.
/// Upstream Finalize does not cancel async jobs or destroy the Go runtime.
pub fn finalize() {
    let mut state = LIBRARY.write();
    if state.initialized {
        log::info!("Finalizing librclone (RcloneFinalize)");
        unsafe { RcloneFinalize() };
        state.initialized = false;
    }
}

/// Refresh library initialization without allowing RPCs through the transition.
/// Config paths survive; this does not promise cancellation of existing jobs/VFS.
pub fn restart() {
    let mut state = LIBRARY.write();
    if state.initialized {
        unsafe { RcloneFinalize() };
        state.initialized = false;
    }
    state.initialize();
}

fn with_library<T>(
    method: &str,
    call: impl FnOnce() -> Result<T, BackendError>,
) -> Result<T, BackendError> {
    if matches!(
        method,
        "config/setpath" | "config/usefile" | "config/setcachedir"
    ) {
        let state = LIBRARY.write();
        state.ready()?;
        call()
    } else {
        // Cancellation must reach an active RPC even when a lifecycle writer is
        // waiting for it. Recursive reads admit these control calls alongside
        // existing readers, while still excluding an acquired write lock.
        let state = if matches!(
            method,
            "operations/cancelread" | "job/stop" | "job/stopgroup"
        ) {
            LIBRARY.read_recursive()
        } else {
            LIBRARY.read()
        };
        state.ready()?;
        call()
    }
}

/// Execute an rc call via librclone FFI.
///
/// `input` must be a JSON object. The `_path` key is set to `endpoint` by the
/// caller (the transport). Returns the parsed JSON output on success.
///
/// On non-200 status, returns `BackendError::Rpc` with the status code and
/// error message extracted from the response body's `"error"` field.
///
/// # Blocking
///
/// This is a synchronous C call that blocks the calling OS thread. Callers
/// MUST wrap it in `tokio::task::spawn_blocking` to avoid stalling the tokio
/// runtime. The `RcloneLibBackend::rpc` impl does this automatically.
pub fn rpc(input: &Value) -> Result<Value, BackendError> {
    let method = input
        .get("_path")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    if method == "config/usefile" && input.get("_async").is_some_and(|value| value != false) {
        return Err(BackendError::Other(
            "config/usefile must run synchronously".into(),
        ));
    }
    with_library(method, || rpc_initialized(input))
}

fn rpc_initialized(input: &Value) -> Result<Value, BackendError> {
    sync_env("RCLONE_CONFIG_PASS");

    // Extract endpoint name from the "_path" field
    let endpoint = input
        .get("_path")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");

    let c_method = CString::new(endpoint)
        .map_err(|e| BackendError::Other(format!("CString conversion failed for method: {e}")))?;

    // Prepare the input JSON string (omitting _path without deep cloning unchanged inputs)
    let input_str = if let Value::Object(map) = input {
        if map.contains_key("_path") {
            let filtered: serde_json::Map<_, _> = map
                .iter()
                .filter(|(k, _)| k.as_str() != "_path")
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            serde_json::to_string(&filtered)?
        } else {
            serde_json::to_string(input)?
        }
    } else {
        serde_json::to_string(input)?
    };

    // Convert to a C string. JSON strings don't contain interior NUL bytes
    // (they'd be escaped as \u0000), so this should always succeed.
    let c_input = CString::new(input_str)
        .map_err(|e| BackendError::Other(format!("CString conversion failed: {e}")))?;

    let result = unsafe { RcloneRpc(c_method.as_ptr(), c_input.as_ptr()) };

    let output_ptr = result.output;
    let status = result.status;

    // If output_ptr is null even on success, that's an error.
    if output_ptr.is_null() {
        return Err(BackendError::Rpc {
            endpoint: endpoint.to_string(),
            status: status as u16,
            message: "null output from librclone (RcloneRpc returned null output pointer)".into(),
        });
    }

    // Convert the output C string to a Rust string. This does NOT free the
    // memory — we do that explicitly below.
    let output_cstr = unsafe { CStr::from_ptr(output_ptr) };
    let output_str = output_cstr.to_str().map_err(|e| {
        // Free before returning the error.
        unsafe { RcloneFreeString(output_ptr) };
        BackendError::Other(format!("librclone output not valid UTF-8: {e}"))
    })?;

    // Parse the output as JSON.
    let parsed: Result<Value, _> = serde_json::from_str(output_str);

    // Free the Go-allocated string NOW, regardless of parse success.
    // This is critical — leaking it wastes Go-managed memory.
    unsafe { RcloneFreeString(output_ptr) };

    let parsed = parsed?;

    // Non-200 status means rclone returned an error. The parsed JSON should
    // have an "error" field with the message.
    if status != 200 {
        let message = parsed
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown rclone error")
            .to_string();
        return Err(BackendError::Rpc {
            endpoint: endpoint.to_string(),
            status: status as u16,
            message,
        });
    }

    Ok(parsed)
}

/// Execute a raw rc call via librclone FFI returning the JSON string directly without intermediate serde_json parsing.
#[cfg(target_os = "android")]
pub fn rpc_raw(method: &str, input_json: &str) -> Result<String, BackendError> {
    with_library(method, || rpc_raw_initialized(method, input_json))
}

#[cfg(target_os = "android")]
fn rpc_raw_initialized(method: &str, input_json: &str) -> Result<String, BackendError> {
    sync_env("RCLONE_CONFIG_PASS");

    let c_method = CString::new(method)
        .map_err(|e| BackendError::Other(format!("CString conversion failed for method: {e}")))?;
    let c_input = CString::new(input_json)
        .map_err(|e| BackendError::Other(format!("CString conversion failed for input: {e}")))?;

    let result = unsafe { RcloneRpc(c_method.as_ptr(), c_input.as_ptr()) };
    let output_ptr = result.output;

    if output_ptr.is_null() {
        return Err(BackendError::Rpc {
            endpoint: method.to_string(),
            status: result.status as u16,
            message: "null output from librclone (RcloneRpc returned null output pointer)".into(),
        });
    }

    let output_cstr = unsafe { CStr::from_ptr(output_ptr) };
    let output_str = output_cstr.to_str().map_err(|e| {
        unsafe { RcloneFreeString(output_ptr) };
        BackendError::Other(format!("librclone output not valid UTF-8: {e}"))
    })?;

    let res = output_str.to_string();
    unsafe { RcloneFreeString(output_ptr) };

    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::{Arc, Barrier, mpsc},
        time::Duration,
    };

    #[test]
    fn native_library_fixture() {
        let Ok(mode) = std::env::var("RCMAN_FFI_TEST_MODE") else {
            return;
        };
        assert!(matches!(
            rpc(&serde_json::json!({"_path":"core/version"})),
            Err(BackendError::NotConnected(_))
        ));
        assert!(matches!(
            rpc(&serde_json::json!({"_path":"operations/cancelread", "readToken":"early"})),
            Err(BackendError::NotConnected(_))
        ));
        let directory = tempfile::tempdir().unwrap();
        let original = directory.path().join("rclone.conf");
        let selected = directory.path().join("selected.conf");
        let cache = directory.path().join("cache");
        std::fs::create_dir(&cache).unwrap();
        std::fs::write(&original, b"[original]\ntype = local\n").unwrap();
        std::fs::write(&selected, b"[selected]\ntype = local\n").unwrap();
        configure_default_paths(&original, &cache).unwrap();

        if mode == "paths" {
            use_config_file(directory.path(), Some(&selected)).unwrap();
            for _ in 0..5 {
                configure_default_paths(&original, &cache).unwrap();
                assert_eq!(
                    rpc(&serde_json::json!({"_path":"config/paths"})).unwrap()["config"],
                    selected.to_string_lossy().as_ref()
                );
            }
            restart();
            assert_eq!(
                rpc(&serde_json::json!({"_path":"config/paths"})).unwrap()["config"],
                selected.to_string_lossy().as_ref()
            );
            let remotes = rpc(&serde_json::json!({"_path":"config/listremotes"})).unwrap();
            assert_eq!(remotes["remotes"], serde_json::json!(["selected"]));
            finalize();
            assert!(matches!(
                rpc(&serde_json::json!({"_path":"core/version"})),
                Err(BackendError::NotConnected(_))
            ));
            configure_default_paths(&original, &cache).unwrap();
            assert_eq!(
                rpc(&serde_json::json!({"_path":"config/paths"})).unwrap()["config"],
                selected.to_string_lossy().as_ref()
            );
        } else if mode == "choice" {
            let data = directory.path();
            use_config_file(data, Some(&selected)).unwrap();
            let config =
                || rpc(&serde_json::json!({"_path":"config/paths"})).unwrap()["config"].clone();
            assert_eq!(config(), selected.to_string_lossy().as_ref());
            assert_eq!(config_file(data), selected);

            assert!(
                rpc(&serde_json::json!({
                    "_path": "config/usefile", "path": original, "_async": true
                }))
                .is_err()
            );
            assert_eq!(config(), selected.to_string_lossy().as_ref());
            let remotes = rpc(&serde_json::json!({"_path":"config/listremotes"})).unwrap();
            assert_eq!(remotes["remotes"], serde_json::json!(["selected"]));

            let choice = data.join(CONFIG_CHOICE);
            std::fs::remove_file(&choice).unwrap();
            assert!(!use_config_file(data, Some(&selected)).unwrap());
            assert_eq!(config_file(data), selected);

            // Go reserves this name for an in-memory config. A refusal restores the disk choice.
            assert!(use_config_file(data, Some(&data.join("notfound"))).is_err());
            assert_eq!(config(), selected.to_string_lossy().as_ref());
            assert_eq!(config_file(data), selected);

            std::fs::remove_file(&choice).unwrap();
            std::fs::create_dir(&choice).unwrap();
            assert!(use_config_file(data, None).is_err());
            assert_eq!(config(), selected.to_string_lossy().as_ref());
            std::fs::remove_dir(&choice).unwrap();

            assert!(use_config_file(data, None).unwrap());
            assert_eq!(config(), original.to_string_lossy().as_ref());
            assert_eq!(config_file(data), original);
            // Same size and time as the selected file: rclone's own check would keep its remotes.
            let remotes = rpc(&serde_json::json!({"_path":"config/listremotes"})).unwrap();
            assert_eq!(remotes["remotes"], serde_json::json!(["original"]));
            // Going back twice finds no choice to remove, and changes nothing.
            assert!(!use_config_file(data, None).unwrap());

            // rclone would end the process loading a file it cannot read, so nothing changes.
            let folder = data.join("folder.conf");
            std::fs::create_dir(&folder).unwrap();
            assert!(use_config_file(data, Some(&folder)).is_err());
            assert_eq!(config(), original.to_string_lossy().as_ref());
            assert_eq!(config_file(data), original);
            // A file that does not exist yet starts empty.
            let new = data.join("new.conf");
            use_config_file(data, Some(&new)).unwrap();
            assert_eq!(config(), new.to_string_lossy().as_ref());
            let remotes = rpc(&serde_json::json!({"_path":"config/listremotes"})).unwrap();
            assert_eq!(remotes["remotes"], serde_json::json!([]));
            // A saved choice that became unreadable falls back to the app's own file.
            std::fs::write(
                data.join(CONFIG_CHOICE),
                folder.to_string_lossy().as_bytes(),
            )
            .unwrap();
            assert_eq!(config_file(data), original);

            std::thread::scope(|scope| {
                for path in [&selected, &new, &selected, &new] {
                    scope.spawn(move || use_config_file(data, Some(path)).unwrap());
                }
            });
            assert_eq!(config(), config_file(data).to_str().unwrap());
        } else if mode == "cancellation" {
            for method in ["operations/cancelread", "job/stop", "job/stopgroup"] {
                let (entered, reading) = mpsc::channel();
                let (release, released) = mpsc::channel();
                let reader = std::thread::spawn(move || {
                    with_library("operations/getfile", || {
                        entered.send(()).unwrap();
                        released.recv_timeout(Duration::from_secs(5)).unwrap();
                        Ok(())
                    })
                    .unwrap();
                });
                reading.recv_timeout(Duration::from_secs(2)).unwrap();
                let writer = std::thread::spawn(|| {
                    with_library("config/setpath", || Ok(())).unwrap();
                });
                // A queued writer blocks ordinary new readers. Keep the active
                // read alive until cancellation can get through that queue.
                let deadline = std::time::Instant::now() + Duration::from_secs(2);
                while LIBRARY.try_read().is_some() {
                    assert!(std::time::Instant::now() < deadline, "Writer did not queue");
                    std::thread::yield_now();
                }
                let (cancelled, cancellation) = mpsc::channel();
                let cancel_release = release.clone();
                let cancel = std::thread::spawn(move || {
                    with_library(method, || {
                        cancelled.send(()).unwrap();
                        cancel_release.send(()).unwrap();
                        Ok(())
                    })
                    .unwrap();
                });
                let result = cancellation.recv_timeout(Duration::from_secs(2));
                // Unblock the threads even if the assertion would fail.
                if result.is_err() {
                    let _ = release.send(());
                }
                reader.join().unwrap();
                writer.join().unwrap();
                cancel.join().unwrap();
                assert!(result.is_ok(), "{method} was blocked by the queued writer");
            }
        } else {
            // Concurrent read RPCs are allowed; a lifecycle change waits for both.
            let release = Arc::new(Barrier::new(3));
            let (entered, waiting) = mpsc::channel();
            let readers: Vec<_> = (0..2)
                .map(|_| {
                    let release = release.clone();
                    let entered = entered.clone();
                    std::thread::spawn(move || {
                        with_library("core/version", || {
                            entered.send(()).unwrap();
                            release.wait();
                            Ok(())
                        })
                        .unwrap()
                    })
                })
                .collect();
            waiting.recv_timeout(Duration::from_secs(2)).unwrap();
            waiting.recv_timeout(Duration::from_secs(2)).unwrap();
            assert!(LIBRARY.try_write().is_none());
            let (done, finished) = mpsc::channel();
            let restarting = std::thread::spawn(move || {
                restart();
                done.send(()).unwrap();
            });
            assert!(finished.recv_timeout(Duration::from_millis(100)).is_err());
            release.wait();
            for reader in readers {
                reader.join().unwrap();
            }
            finished.recv_timeout(Duration::from_secs(5)).unwrap();
            restarting.join().unwrap();
            rpc(&serde_json::json!({"_path":"core/version"})).unwrap();

            with_library("config/setpath", || {
                assert!(LIBRARY.try_read().is_none());
                assert!(LIBRARY.try_read_recursive().is_none());
                Ok(())
            })
            .unwrap();
        }
        finalize();
    }

    fn run_fixture(mode: &str) {
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "rclone::backend::rclone_ffi::tests::native_library_fixture",
                "--nocapture",
            ])
            .env("RCMAN_FFI_TEST_MODE", mode)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn repeated_defaults_and_restart_preserve_the_selected_config() {
        run_fixture("paths");
    }

    #[test]
    fn a_chosen_config_file_is_used_now_and_kept_for_the_next_start() {
        run_fixture("choice");
    }

    #[test]
    fn without_a_saved_choice_the_app_s_own_config_file_is_used() {
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path();
        assert_eq!(config_file(data), data.join("rclone.conf"));

        std::fs::write(data.join(CONFIG_CHOICE), "").unwrap();
        assert_eq!(config_file(data), data.join("rclone.conf"));

        let chosen = "/storage/emulated/0/Sync files/my rclone.conf";
        std::fs::write(data.join(CONFIG_CHOICE), chosen).unwrap();
        assert_eq!(config_file(data), Path::new(chosen));
    }

    #[test]
    fn only_a_config_file_rclone_can_read_or_create_is_openable() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("rclone.conf");
        assert!(openable(&file).is_ok(), "a missing file starts empty");
        std::fs::write(&file, "[a]\ntype = local\n").unwrap();
        assert!(openable(&file).is_ok());
        assert!(openable(directory.path()).is_err(), "a folder is refused");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o000)).unwrap();
            // Root opens any file; only an ordinary user sees the refusal.
            if std::fs::File::open(&file).is_err() {
                let error = openable(&file).unwrap_err().to_string();
                assert!(error.contains("Cannot open the config file"), "{error}");
            }
        }
    }

    #[test]
    fn lifecycle_changes_wait_for_calls_without_serializing_readers() {
        run_fixture("concurrency");
    }

    #[test]
    fn cancellation_reaches_active_calls_while_a_config_writer_waits() {
        run_fixture("cancellation");
    }
}
