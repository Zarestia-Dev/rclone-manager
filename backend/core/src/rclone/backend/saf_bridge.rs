use jni::objects::{Global, JByteArray, JClass, JObject, JString, JValue};
use jni::signature::MethodSignature;
use jni::strings::JNIStr;
use jni::{EnvUnowned, jni_sig, jni_str};
use std::sync::OnceLock;

use crate::rclone::backend::rclone_ffi;

static JAVA_VM: OnceLock<jni::JavaVM> = OnceLock::new();
static BRIDGE_CLASS: OnceLock<Global<JClass>> = OnceLock::new();

fn cache_java_vm(env: &mut jni::Env) {
    if JAVA_VM.get().is_none()
        && let Ok(vm) = env.get_java_vm()
    {
        let _ = JAVA_VM.set(vm);
    }
    if BRIDGE_CLASS.get().is_none() {
        if let Ok(cls) = env.find_class(jni_str!("com/rclone/manager/RcloneSafBridge")) {
            if let Ok(global) = env.new_global_ref(&cls) {
                let _ = BRIDGE_CLASS.set(global);
            }
        } else {
            env.exception_clear();
        }
    }
}

/// Runs `call` against the cached `RcloneSafBridge` class. `None` when the bridge is not
/// initialized yet or the call failed; a Java exception the call raised is cleared.
fn with_bridge<R>(
    call: impl FnOnce(&mut jni::Env, &JClass) -> Result<R, jni::errors::Error>,
) -> Option<R> {
    let (vm, cls) = (JAVA_VM.get()?, BRIDGE_CLASS.get()?);
    vm.attach_current_thread(|env| {
        let result = call(env, cls.as_ref());
        if result.is_err() {
            env.exception_clear();
        }
        result
    })
    .inspect_err(|error| log::error!("Android bridge call failed: {error}"))
    .ok()
}

/// Calls a static `void` method of the bridge with primitive arguments.
fn call_void(name: &JNIStr, sig: &MethodSignature<'_, '_>, args: &[JValue]) {
    with_bridge(|env, cls| env.call_static_method(cls, name, sig, args).map(|_| ()));
}

/// Calls a static method without arguments that answers true or false; a failed call is false.
fn call_bool(name: &JNIStr) -> bool {
    with_bridge(|env, cls| env.call_static_method(cls, name, jni_sig!("()Z"), &[])?.z())
        .unwrap_or(false)
}

/// Calls a bridge method that takes one string and reports whether it opened something.
fn open_string(name: &JNIStr, value: &str) -> bool {
    with_bridge(|env, cls| {
        let value = env.new_string(value)?;
        env.call_static_method(
            cls,
            name,
            jni_sig!("(Ljava/lang/String;)Z"),
            &[(&value).into()],
        )?
        .z()
    })
    .unwrap_or(false)
}

/// Calls a bridge method without arguments that answers a JSON list; a failed call is empty.
fn call_list<T: serde::de::DeserializeOwned>(name: &JNIStr) -> Vec<T> {
    with_bridge(|env, cls| {
        let value = env
            .call_static_method(cls, name, jni_sig!("()Ljava/lang/String;"), &[])?
            .l()?;
        let json: String = env.cast_local::<JString>(value)?.mutf8_chars(env)?.into();
        Ok(json)
    })
    .and_then(|json| serde_json::from_str(&json).ok())
    .unwrap_or_default()
}

/// Opens the system's installer for the APK. 0: it opened, 1: the permission to install apps
/// was asked for first, -1: the package was refused.
pub fn install_update_apk(path: &str) -> i32 {
    with_bridge(|env, cls| {
        let path = env.new_string(path)?;
        env.call_static_method(
            cls,
            jni_str!("installUpdateApk"),
            jni_sig!("(Ljava/lang/String;)I"),
            &[(&path).into()],
        )?
        .i()
    })
    .unwrap_or(-1)
}

/// Whether the app sees every file in the shared storage. Without this Android leaves the files of
/// other apps out of a folder's list, with no error.
pub fn is_all_files_access_granted() -> bool {
    call_bool(jni_str!("isAllFilesAccessGranted"))
}

pub fn is_network_metered() -> bool {
    call_bool(jni_str!("isNetworkMetered"))
}

/// Registers the Android network callback that reports metered changes to
/// `utils::io::network::on_metered_changed`.
pub fn start_network_monitor() -> bool {
    call_bool(jni_str!("startNetworkMonitor"))
}

/// Stops keep-alive and finishes the activity for a user quit, so Tauri's event loop sees the
/// window destroyed and ends the process. False when there is no activity whose end it could
/// see.
pub fn request_quit() -> bool {
    call_bool(jni_str!("requestQuit"))
}

pub fn notify_roots_changed() {
    call_void(jni_str!("notifyRootsChanged"), &jni_sig!("()V"), &[]);
}

/// Sends the mounts to the documents provider, which then tells the system that its roots
/// changed; a list it already has is not sent again. `read` runs under the lock, so of two
/// updates at once the later one sends the newer list.
pub fn update_mounted_remotes(
    read: impl FnOnce() -> Vec<crate::utils::types::remotes::MountedRemote>,
) {
    static SENT: parking_lot::Mutex<Option<Vec<crate::utils::types::remotes::MountedRemote>>> =
        parking_lot::Mutex::new(None);
    let mut sent = SENT.lock();
    let remotes = read();
    if sent.as_ref() == Some(&remotes) {
        return;
    }
    let json_str = serde_json::to_string(&remotes).unwrap_or_else(|_| "[]".to_string());
    let delivered = with_bridge(|env, cls| {
        let jstr = env.new_string(&json_str)?;
        env.call_static_method(
            cls,
            jni_str!("updateMountedRemotes"),
            jni_sig!("(Ljava/lang/String;)V"),
            &[(&jstr).into()],
        )
        .map(|_| ())
    });
    *sent = delivered.map(|()| remotes);
}

/// The mounts last sent to the documents provider, which it keeps across process restarts.
pub fn stored_mounted_remotes() -> Vec<crate::utils::types::remotes::MountedRemote> {
    call_list(jni_str!("storedMountedRemotes"))
}

/// The phone's storage, SD cards and USB drives.
pub fn storage_volumes() -> Vec<crate::rclone::queries::filesystem::LocalDrive> {
    call_list(jni_str!("storageVolumes"))
}

pub fn open_saf_remote(remote_name: &str) -> bool {
    open_string(jni_str!("openSafRemote"), remote_name)
}

pub fn open_local_path(path: &str) -> bool {
    open_string(jni_str!("openLocalPath"), path)
}

pub fn open_content_uri_fd(uri: &str, mode: &str) -> Result<std::os::fd::RawFd, String> {
    with_bridge(|env, cls| {
        let uri = env.new_string(uri)?;
        let mode = env.new_string(mode)?;
        env.call_static_method(
            cls,
            jni_str!("openContentUriFd"),
            jni_sig!("(Ljava/lang/String;Ljava/lang/String;)I"),
            &[(&uri).into(), (&mode).into()],
        )?
        .i()
    })
    .filter(|fd| *fd >= 0)
    .ok_or_else(|| format!("Failed to open {uri}"))
}

/// Whether the app's activity is in front, so the user is looking at it.
pub fn is_app_in_foreground() -> bool {
    call_bool(jni_str!("isAppInForeground"))
}

/// Posts a regular notification from Kotlin, which works with or without an activity.
pub fn show_notification(title: &str, body: &str) -> bool {
    with_bridge(|env, cls| {
        let title = env.new_string(title)?;
        let body = env.new_string(body)?;
        env.call_static_method(
            cls,
            jni_str!("showNotification"),
            jni_sig!("(Ljava/lang/String;Ljava/lang/String;)V"),
            &[(&title).into(), (&body).into()],
        )
        .map(|_| ())
    })
    .is_some()
}

/// Tells the foreground service what is running so it can start, stop and refresh its
/// notification. `text` is the already translated summary and `progress` the translated line
/// under it while jobs run; `percent` is -1 while rclone does not know how much the jobs
/// transfer.
pub fn sync_keep_alive(
    keep_alive: bool,
    jobs: usize,
    mounts: usize,
    serves: usize,
    text: &str,
    progress: &str,
    percent: i32,
) {
    with_bridge(|env, cls| {
        let text = env.new_string(text)?;
        let progress = env.new_string(progress)?;
        env.call_static_method(
            cls,
            jni_str!("syncKeepAlive"),
            jni_sig!("(ZIIILjava/lang/String;Ljava/lang/String;I)V"),
            &[
                JValue::Bool(keep_alive),
                JValue::Int(jobs as i32),
                JValue::Int(mounts as i32),
                JValue::Int(serves as i32),
                (&text).into(),
                (&progress).into(),
                JValue::Int(percent),
            ],
        )
        .map(|_| ())
    });
}

/// The next scheduled run in epoch milliseconds, or 0 for none; Android sets an alarm for it.
pub fn set_schedule_wakeup(at_millis: i64) {
    call_void(
        jni_str!("setScheduleWakeup"),
        &jni_sig!("(J)V"),
        &[JValue::Long(at_millis)],
    );
}

/// Whether the vault has been locked since the backend started, so nothing runs until it is
/// unlocked in the app; the keep-alive notification says so.
pub fn set_vault_locked(locked: bool) {
    call_void(
        jni_str!("setVaultLocked"),
        &jni_sig!("(Z)V"),
        &[JValue::Bool(locked)],
    );
}

/// Stores the start-on-boot choice for the boot receiver, which runs before any native code can
/// read the settings.
pub fn set_start_on_boot(start_on_boot: bool) {
    call_void(
        jni_str!("setStartOnBoot"),
        &jni_sig!("(Z)V"),
        &[JValue::Bool(start_on_boot)],
    );
}

/// Whether a folder watcher has changes waiting for their run; the device stays awake meanwhile.
pub fn set_watch_pending(pending: bool) {
    call_void(
        jni_str!("setWatchPending"),
        &jni_sig!("(Z)V"),
        &[JValue::Bool(pending)],
    );
}

#[unsafe(no_mangle)]
pub extern "C" fn Java_com_rclone_manager_RcloneSafBridge_nativeInitSaf<'local>(
    mut env_unowned: EnvUnowned<'local>,
    _class: JClass<'local>,
    context: JObject<'local>,
    files_dir: JString<'local>,
    cache_dir: JString<'local>,
) {
    env_unowned
        .with_env(|env| {
            cache_java_vm(env);
            rustls_platform_verifier::android::init_with_env(env, context)?;
            // The provider calls this before every operation.
            if rclone_ffi::is_configured() {
                return Ok(());
            }
            let data_dir = std::path::PathBuf::from(files_dir.try_to_string(env)?);
            let cache_dir = std::path::PathBuf::from(cache_dir.try_to_string(env)?);
            // The Local backend's config file, also when the app has not started.
            let config = rclone_ffi::config_file(&data_dir);
            let _ = std::fs::create_dir_all(&cache_dir);

            if let Err(error) = rclone_ffi::configure_default_paths(&config, &cache_dir) {
                log::error!("SAF librclone initialization failed: {error}");
            }
            // The chosen file cannot be opened, so the app's own file is in use: the
            // stored roots belong to the chosen one, and a remote of the same name here is
            // another account.
            if rclone_ffi::config_choice(&data_dir).is_some_and(|chosen| chosen != config) {
                update_mounted_remotes(Vec::new);
            }

            Ok::<(), jni::errors::Error>(())
        })
        .resolve::<jni::errors::ThrowRuntimeExAndDefault>();
}

#[unsafe(no_mangle)]
pub extern "C" fn Java_com_rclone_manager_RcloneSafBridge_nativeRpc<'local>(
    mut env_unowned: EnvUnowned<'local>,
    _class: JClass<'local>,
    endpoint: JString<'local>,
    json_payload: JString<'local>,
) -> JString<'local> {
    env_unowned
        .with_env(|env| {
            let endpoint = endpoint.try_to_string(env)?;
            let payload = json_payload.try_to_string(env)?;
            let answer = rclone_ffi::rpc_raw(&endpoint, &payload)
                .unwrap_or_else(|e| serde_json::json!({ "error": e.to_string() }).to_string());
            env.new_string(answer)
        })
        .resolve::<jni::errors::ThrowRuntimeExAndDefault>()
}

#[unsafe(no_mangle)]
pub extern "C" fn Java_com_rclone_manager_RcloneSafBridge_nativeOnMeteredChanged<'local>(
    _env: EnvUnowned<'local>,
    _class: JClass<'local>,
    is_metered: jni::sys::jboolean,
) {
    crate::utils::io::network::on_metered_changed(is_metered);
}

// Both calls below go through a buffer of their own: they can block on the network, so they
// must not run inside a critical array section, which keeps the runtime from moving objects.

/// Fills `data` from the open file; the bytes read, or -1 when the read failed.
#[unsafe(no_mangle)]
pub extern "C" fn Java_com_rclone_manager_RcloneSafBridge_nativeVfsRead<'local>(
    mut env_unowned: EnvUnowned<'local>,
    _class: JClass<'local>,
    handle_id: i64,
    offset: i64,
    count: i32,
    data: JByteArray<'local>,
) -> i32 {
    env_unowned
        .with_env(|env| {
            let mut buffer = vec![0i8; count as usize];
            let read =
                unsafe { RcloneVfsRead(handle_id, offset, count, buffer.as_mut_ptr().cast()) };
            if read > 0 {
                data.set_region(env, 0, &buffer[..read as usize])?;
            }
            Ok::<i32, jni::errors::Error>(read)
        })
        .resolve::<jni::errors::ThrowRuntimeExAndDefault>()
}

/// Writes the first `count` bytes of `data`; the bytes written, or -1 when the write failed.
#[unsafe(no_mangle)]
pub extern "C" fn Java_com_rclone_manager_RcloneSafBridge_nativeVfsWrite<'local>(
    mut env_unowned: EnvUnowned<'local>,
    _class: JClass<'local>,
    handle_id: i64,
    offset: i64,
    count: i32,
    data: JByteArray<'local>,
) -> i32 {
    env_unowned
        .with_env(|env| {
            let mut buffer = vec![0i8; count as usize];
            data.get_region(env, 0, &mut buffer)?;
            Ok::<i32, jni::errors::Error>(unsafe {
                RcloneVfsWrite(handle_id, offset, count, buffer.as_ptr().cast())
            })
        })
        .resolve::<jni::errors::ThrowRuntimeExAndDefault>()
}

unsafe extern "C" {
    fn RcloneVfsRead(handle_id: i64, offset: i64, count: i32, out_ptr: *mut u8) -> i32;
    fn RcloneVfsWrite(handle_id: i64, offset: i64, count: i32, in_ptr: *const u8) -> i32;
}
