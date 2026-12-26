package com.rclone.manager

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.system.Os
import androidx.annotation.Keep
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** An rclone include rule for names containing [query], with glob characters taken literally. */
internal fun containsGlob(query: String): String {
  val escaped = buildString {
    for (c in query) {
      if (c in "\\*?[]{}") append('\\')
      append(c)
    }
  }
  return "*$escaped*"
}

/** [path] below the fs [base] ("remote:", "remote:folder"), as rclone writes it. */
internal fun joinFs(base: String, path: String): String = when {
  path.isEmpty() -> base
  // "remote:/path" is not "remote:path" on every backend: SFTP reads it from the server's root.
  base.endsWith(':') || base.endsWith('/') -> base + path
  else -> "$base/$path"
}

/** The document id the system's storage provider gives a folder of shared storage or an SD card. */
internal fun externalStorageDocumentId(path: String): String? {
  val match = Regex("/(?:(sdcard|storage/emulated/0)|storage/([0-9A-F]{4}-[0-9A-F]{4}))(?:/(.*))?").matchEntire(path)
    ?: return null
  val volume = match.groupValues[2].ifEmpty { "primary" }
  return "$volume:${match.groupValues[3].trimEnd('/')}"
}

data class SafRootItem(val remoteName: String, val source: String)

object RcloneSafBridge {

  @JvmStatic
  @Keep
  fun installUpdateApk(path: String): Int {
    val context = appContext ?: return -1
    return RcloneAppUpdater.install(context, path)
  }

  /**
   * Set by Rust before it asks Tauri to exit. From then on the activity's destruction is
   * final, so the Rust window is no longer preserved and Tauri's event loop can end the
   * process. Back and swipe-away never set it.
   */
  @Volatile
  var quitRequested = false
    private set

  /**
   * Returns whether an activity is there to be finished. Without one (swiped away) nothing
   * would end Tauri's event loop, so the caller ends the process.
   */
  @JvmStatic
  @Keep
  fun requestQuit(): Boolean {
    quitRequested = true
    appContext?.let { context ->
      // A started service outliving the process would be restarted by START_STICKY.
      RcloneKeepAliveService.stopService(context, true)
      context.stopService(Intent(context, RcloneKeepAliveService::class.java))
    }
    return MainActivity.finishForQuit()
  }

  @Volatile
  var appContext: Context? = null
  // Read without the lock by the document I/O threads.
  @Volatile
  private var isLibraryLoaded = false
  private var isEnvironmentConfigured = false
  @Volatile
  private var areShortcutsInitialized = false

  @Synchronized
  private fun loadNativeLibraries(context: Context) {
    if (isLibraryLoaded) return
    if (!isEnvironmentConfigured) {
      // Establish native paths before dlopen starts Rust/Go worker threads.
      // JNI reinitialization and Activity recreation must never rewrite them.
      val configPath = context.filesDir.absolutePath
      val cachePath = context.cacheDir.absolutePath
      Os.setenv("HOME", configPath, true)
      Os.setenv("XDG_CONFIG_HOME", configPath, true)
      Os.setenv("XDG_CACHE_HOME", cachePath, true)
      Os.setenv("TMPDIR", cachePath, true)
      Os.setenv("TMP", cachePath, true)
      // The Go runtime reads this when it loads. Without a limit its heap keeps growing until
      // Android's low memory killer ends the process.
      if (System.getenv("GOMEMLIMIT") == null) {
        Os.setenv("GOMEMLIMIT", "384MiB", true)
      }
      isEnvironmentConfigured = true
    }
    try {
      System.loadLibrary("rclone")
    } catch (e: Throwable) {
      Logger.error("Failed to load librclone.so: ${e.message}")
    }
    try {
      System.loadLibrary("rclone_manager_lib")
      isLibraryLoaded = true
    } catch (e: Throwable) {
      Logger.error("Failed to load librclone_manager_lib.so: ${e.message}")
    }
  }

  private external fun nativeInitSaf(context: Context, filesDir: String, cacheDir: String)
  private external fun nativeRpc(endpoint: String, jsonPayload: String): String
  private external fun nativeVfsRead(handleId: Long, offset: Long, count: Int, byteArray: ByteArray): Int
  private external fun nativeVfsWrite(handleId: Long, offset: Long, count: Int, byteArray: ByteArray): Int
  private external fun nativeOnMeteredChanged(isMetered: Boolean)
  private external fun nativeStartCore(dataDir: String, cacheDir: String)
  private external fun nativeQuit(): Boolean
  private external fun nativeStopAllJobs()
  private external fun nativeNotifyVfsCreated(fs: String)

  private const val BOOT_PREFS_NAME = "rclone_boot_prefs"
  private const val KEY_START_ON_BOOT = "start_on_boot"

  /** Starts the backend without an activity, as after a boot. The activity attaches to it later. */
  fun startCore(context: Context) {
    val appCtx = context.applicationContext
    ensureInitialized(appCtx)
    if (!isLibraryLoaded) return
    try {
      nativeStartCore(appCtx.applicationInfo.dataDir, appCtx.cacheDir.absolutePath)
    } catch (e: Throwable) {
      Logger.error("startCore failed: ${e.message}")
    }
  }

  /** Read by the boot receiver, which runs before any native code can read the settings. */
  fun isStartOnBootEnabled(context: Context): Boolean =
    context.applicationContext.getSharedPreferences(BOOT_PREFS_NAME, Context.MODE_PRIVATE)
      .getBoolean(KEY_START_ON_BOOT, false)

  /**
   * Called by the backend with the next scheduled run (epoch milliseconds, 0 for none). The
   * device sleeps without a wake lock, so an alarm wakes it for that run.
   */
  @JvmStatic
  @Keep
  fun setScheduleWakeup(atMillis: Long) {
    val ctx = appContext ?: return
    try {
      val alarms = ctx.getSystemService(AlarmManager::class.java) ?: return
      val wakeup = PendingIntent.getBroadcast(
        ctx,
        0,
        Intent(ctx, SafBootReceiver::class.java).setAction(SafBootReceiver.ACTION_SCHEDULE_WAKEUP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      if (atMillis <= 0) {
        alarms.cancel(wakeup)
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarms.canScheduleExactAlarms()) {
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, wakeup)
      } else {
        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, wakeup)
      }
    } catch (e: Throwable) {
      Logger.error("Failed to set the schedule wakeup: ${e.message}")
    }
  }

  @JvmStatic
  @Keep
  fun setVaultLocked(locked: Boolean) {
    RcloneKeepAliveService.setVaultLocked(locked)
  }

  /** Called by the backend while a folder watcher has changes waiting for their run. */
  @JvmStatic
  @Keep
  fun setWatchPending(pending: Boolean) {
    RcloneKeepAliveService.setWatchPending(pending)
  }

  @JvmStatic
  @Keep
  fun setStartOnBoot(startOnBoot: Boolean) {
    val ctx = appContext ?: return
    // Called every few seconds while jobs run, so the choice is written only when it changes.
    val prefs = ctx.getSharedPreferences(BOOT_PREFS_NAME, Context.MODE_PRIVATE)
    if (!prefs.contains(KEY_START_ON_BOOT) || prefs.getBoolean(KEY_START_ON_BOOT, false) != startOnBoot) {
      prefs.edit().putBoolean(KEY_START_ON_BOOT, startOnBoot).apply()
    }
  }

  @JvmStatic
  @Keep
  fun syncKeepAlive(
    keepAlive: Boolean,
    jobs: Int,
    mounts: Int,
    serves: Int,
    text: String,
    progress: String,
    percent: Int
  ) {
    val ctx = appContext ?: return
    RcloneKeepAliveService.sync(ctx, keepAlive, jobs, mounts, serves, text, progress, percent)
  }

  @JvmStatic
  @Keep
  fun isAppInForeground(): Boolean = MainActivity.isInForeground()

  @JvmStatic
  @Keep
  fun showNotification(title: String, body: String) {
    val ctx = appContext ?: return
    try {
      RcloneNotifications.showAlert(ctx, title, body)
    } catch (e: Throwable) {
      Logger.error("showNotification failed: ${e.message}")
    }
  }

  /** The notification's quit action: the same graceful shutdown as quitting inside the app. */
  fun quitApp() {
    val handled = isLibraryLoaded && try {
      nativeQuit()
    } catch (e: Throwable) {
      Logger.error("nativeQuit failed: ${e.message}")
      false
    }
    if (!handled) {
      // No backend runs, so there is nothing to stop gracefully.
      requestQuit()
      Process.killProcess(Process.myPid())
    }
  }

  fun stopAllJobs() {
    if (!isLibraryLoaded) return
    try {
      nativeStopAllJobs()
    } catch (e: Throwable) {
      Logger.error("nativeStopAllJobs failed: ${e.message}")
    }
  }

  private val activeHandleCount = AtomicInteger(0)
  // Handles opened for writing: their files upload after they are closed.
  private val writeHandles = ConcurrentHashMap.newKeySet<Long>()
  // One thread polls the pending uploads, so a close never races a poll that is ending.
  private val uploadPoller = Executors.newSingleThreadScheduledExecutor()
  // The next poll; touched only on the poller thread.
  private var nextUploadPoll: ScheduledFuture<*>? = null
  private const val UPLOAD_POLL_MS = 5_000L

  fun getActiveHandleCount(): Int = activeHandleCount.get()

  /**
   * The documents provider calls this before every operation. The native part is cheap once
   * librclone is ready and starts it again after the engine finalized it, so it runs every time
   * and needs no lock; only the shortcut update, an IPC to the system, is done once.
   */
  fun ensureInitialized(context: Context) {
    try {
      val appCtx = context.applicationContext
      appContext = appCtx
      loadNativeLibraries(appCtx)
      if (!isLibraryLoaded) return
      // Match Tauri PathPlugin.getDataDir(), including DocumentsProvider-only startup.
      val configDirPath = appCtx.applicationInfo.dataDir
      val cacheDirPath = appCtx.cacheDir.absolutePath
      nativeInitSaf(appCtx, configDirPath, cacheDirPath)
      if (!areShortcutsInitialized) {
        areShortcutsInitialized = true
        updateAppShortcuts(appCtx)
      }
    } catch (e: Throwable) {
      Logger.error("ensureInitialized error: ${e.message}")
    }
  }

  /** Without it Android leaves the files of other apps out of a folder's list, with no error. */
  @JvmStatic
  @Keep
  fun isAllFilesAccessGranted(): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) return Environment.isExternalStorageManager()
    // Android 10 also needs the legacy storage mode, which the manifest asks for.
    if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q && !Environment.isExternalStorageLegacy()) return false
    return appContext?.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
      PackageManager.PERMISSION_GRANTED
  }

  /**
   * The phone's own storage, then the cards and USB drives in it under the names Android gives
   * them, as the backend's `LocalDrive`s.
   */
  @JvmStatic
  @Keep
  fun storageVolumes(): String {
    val volumes = JSONArray()
    val storage = appContext?.getSystemService(StorageManager::class.java) ?: return volumes.toString()
    for (volume in storage.storageVolumes.sortedByDescending { it.isPrimary }) {
      if (volume.state != Environment.MEDIA_MOUNTED && volume.state != Environment.MEDIA_MOUNTED_READ_ONLY) continue
      val directory = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> volume.directory
        volume.isPrimary -> Environment.getExternalStorageDirectory()
        // Before Android 11 apps cannot reach USB drives, which then have no folder here.
        else -> volume.uuid?.let { File("/storage", it) }?.takeIf { it.exists() }
      } ?: continue
      volumes.put(
        JSONObject()
          .put("id", directory.path)
          .put("name", directory.path)
          .put("label", if (volume.isPrimary) "nautilus.titles.internalStorage" else volume.getDescription(appContext))
          .put("total_space", directory.totalSpace)
          .put("file_system", "")
      )
    }
    return volumes.toString()
  }

  @JvmStatic
  @Keep
  fun isNetworkMetered(): Boolean {
    val ctx = appContext ?: return false
    return try {
      val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      cm?.isActiveNetworkMetered ?: false
    } catch (e: Throwable) {
      Logger.error("isNetworkMetered error: ${e.message}")
      false
    }
  }

  @Volatile
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  @Volatile
  private var lastMetered: Boolean? = null

  /**
   * Reports metered changes to Rust as they happen, instead of Rust asking every few seconds.
   * Capability callbacks also fire for signal strength, so only real changes are passed on.
   */
  @JvmStatic
  @Keep
  @Synchronized
  fun startNetworkMonitor(): Boolean {
    if (networkCallback != null) return true
    val ctx = appContext ?: return false
    return try {
      val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return false
      val callback = object : ConnectivityManager.NetworkCallback() {
        // The capabilities come with the callback; asking ConnectivityManager here would race.
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
          reportMetered(isMetered(caps))
        }

        override fun onLost(network: Network) {
          reportMetered(false)
        }
      }
      cm.registerDefaultNetworkCallback(callback)
      networkCallback = callback
      true
    } catch (e: Throwable) {
      Logger.error("startNetworkMonitor failed: ${e.message}")
      false
    }
  }

  private fun isMetered(caps: NetworkCapabilities): Boolean =
    !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) &&
      !(Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_TEMPORARILY_NOT_METERED))

  private fun reportMetered(metered: Boolean) {
    if (metered == lastMetered || !isLibraryLoaded) return
    lastMetered = metered
    try {
      nativeOnMeteredChanged(metered)
    } catch (e: Throwable) {
      Logger.error("nativeOnMeteredChanged failed: ${e.message}")
    }
  }

  @JvmStatic
  @Keep
  fun notifyRootsChanged() {
    try {
      val ctx = appContext ?: return
      val rootsUri = DocumentsContract.buildRootsUri("${ctx.packageName}.documents")
      ctx.contentResolver.notifyChange(rootsUri, null)
      updateAppShortcuts(ctx)
    } catch (e: Exception) {
      Logger.error("notifyRootsChanged failed: ${e.message}")
    }
  }

  @JvmStatic
  @Keep
  fun openContentUriFd(uriString: String, mode: String): Int {
    val ctx = appContext ?: return -1
    return try {
      val uri = Uri.parse(uriString)
      val pfd = ctx.contentResolver.openFileDescriptor(uri, mode) ?: return -1
      pfd.detachFd()
    } catch (e: Throwable) {
      Logger.error("openContentUriFd failed for $uriString: ${e.message}")
      -1
    }
  }

  fun rpc(endpoint: String, params: JSONObject = JSONObject()): JSONObject {
    return try {
      val context = appContext ?: return JSONObject().put("error", "SAF bridge not initialized")
      loadNativeLibraries(context)
      if (!isLibraryLoaded) return JSONObject().put("error", "Native library not loaded")
      val resStr = nativeRpc(endpoint, params.toString())
      JSONObject(resStr)
    } catch (e: Throwable) {
      Logger.error("rpc $endpoint error: ${e.message}")
      JSONObject().put("error", e.message ?: "Unknown error")
    }
  }

  private const val PREFS_NAME = "rclone_saf_prefs"
  private const val KEY_MOUNTED_REMOTES = "mounted_remotes"

  private val rootsLock = Any()
  @Volatile
  private var isMountedRemotesLoaded = false
  @Volatile
  private var cachedSafRoots: List<SafRootItem> = emptyList()

  /**
   * What the app has mounted under this name, or null when it is not mounted. An unmounted
   * remote must not reach rclone: a file manager that still holds the old root would bring the
   * VFS, and with it the mount, back, and a "remote:folder" mount would turn into the whole
   * remote. The file manager may open a document before it asks for the roots, so the stored
   * mounts are loaded here too.
   */
  private fun mountedSource(remoteName: String): String? =
    getSafRoots().find { it.remoteName == remoteName }?.source

  private fun loadMountedRemotesIfNeeded() {
    if (isMountedRemotesLoaded) return
    if (appContext == null) return
    synchronized(rootsLock) {
      if (!isMountedRemotesLoaded) updateMountedRemotesInternal(storedMountedRemotes(), saveToPrefs = false)
    }
  }

  /** The mounts stored by [updateMountedRemotes], read by the backend when it starts again. */
  @JvmStatic
  @Keep
  fun storedMountedRemotes(): String {
    val ctx = appContext ?: return "[]"
    return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY_MOUNTED_REMOTES, "[]") ?: "[]"
  }

  @JvmStatic
  @Keep
  fun updateMountedRemotes(jsonPayload: String) {
    updateMountedRemotesInternal(jsonPayload, saveToPrefs = true)
  }

  private fun updateMountedRemotesInternal(jsonPayload: String, saveToPrefs: Boolean) {
    try {
      val arr = JSONArray(jsonPayload)
      val newRoots = mutableListOf<SafRootItem>()
      for (i in 0 until arr.length()) {
        val item = arr.getJSONObject(i)
        val fs = item.getString("fs")
        newRoots.add(SafRootItem(item.getString("mount_point").removePrefix("saf://"), fs))
      }
      synchronized(rootsLock) {
        cachedSafRoots = newRoots
        isMountedRemotesLoaded = true
      }

      if (saveToPrefs) {
        appContext?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)?.edit()?.apply {
          putString(KEY_MOUNTED_REMOTES, jsonPayload)
          apply()
        }
      }

      Logger.info("updateMountedRemotes: active mounted remotes = $newRoots")
      notifyRootsChanged()
    } catch (e: Exception) {
      Logger.error("updateMountedRemotes error: ${e.message}")
    }
  }

  fun getSafRoots(): List<SafRootItem> {
    loadMountedRemotesIfNeeded()
    return cachedSafRoots
  }

  /** Runs a call of the mount's VFS on [path]; null when it is not mounted or the call failed. */
  private fun vfsCall(command: String, remote: String, path: String, mode: String? = null): JSONObject? {
    val fs = mountedSource(remote) ?: return null
    // JSONObject leaves out a key whose value is null.
    val res = rpc("vfs/stream/$command", JSONObject().put("fs", fs).put("remote", path).put("mode", mode))
    if (res.has("error")) return null
    if (res.optBoolean("created_vfs")) {
      try {
        nativeNotifyVfsCreated(fs)
      } catch (e: Throwable) {
        Logger.error("notifyVfsCreated failed for $fs: ${e.message}")
      }
    }
    return res
  }

  /** Null when the listing failed, so callers can tell an error from an empty directory. */
  fun listDirectory(remote: String, path: String): JSONArray? =
    vfsCall("list", remote, path)?.let { it.optJSONArray("list") ?: JSONArray() }

  fun getFileInfo(remote: String, path: String): JSONObject? =
    vfsCall("stat", remote, path)?.optJSONObject("item")

  /**
   * Makes the VFS read the folder again. The changes below go to the remote directly, so until
   * then the VFS would not know a new document and would still report a removed one.
   */
  fun forgetDirectory(remote: String, path: String) {
    val fs = mountedSource(remote) ?: return
    rpc("vfs/stream/forget", JSONObject().put("fs", fs).put("remote", path))
  }

  fun openVfsFile(remote: String, path: String, mode: String): JSONObject? {
    val res = vfsCall("open", remote, path, mode) ?: return null
    activeHandleCount.incrementAndGet()
    if (mode.contains('w')) writeHandles.add(res.getLong("handle_id"))
    mainHandler.removeCallbacks(stopIdleService)
    appContext?.let { RcloneKeepAliveService.startForDocuments(it) }
    RcloneKeepAliveService.refreshLocks()
    return res
  }

  fun readVfsFile(handleId: Long, offset: Long, count: Int, destination: ByteArray): Int =
    nativeVfsRead(handleId, offset, count, destination)

  fun writeVfsFile(handleId: Long, offset: Long, source: ByteArray, count: Int): Int =
    nativeVfsWrite(handleId, offset, count, source)

  fun closeVfsFile(handleId: Long) {
    rpc("vfs/stream/close", JSONObject().put("handle_id", handleId))
    if (activeHandleCount.decrementAndGet() == 0) stopServiceWhenIdle()
    if (writeHandles.remove(handleId)) uploadPoller.execute { pollPendingUploads() }
    RcloneKeepAliveService.refreshLocks()
  }

  // The VFS uploads a written file a few seconds after it is closed. Until every upload is done,
  // the service keeps the device awake and does not stop.
  private fun pollPendingUploads() {
    nextUploadPoll?.cancel(false)
    nextUploadPoll = null
    // A failed call reads as not busy, so a broken bridge cannot keep the device awake.
    val pending = rpc("vfs/stream/busy").optBoolean("busy", false)
    RcloneKeepAliveService.setUploadsPending(pending)
    if (pending) {
      nextUploadPoll = uploadPoller.schedule({ pollPendingUploads() }, UPLOAD_POLL_MS, TimeUnit.MILLISECONDS)
    } else if (activeHandleCount.get() == 0) {
      stopServiceWhenIdle()
    }
  }

  fun createDirectory(remote: String, path: String): Boolean {
    val fs = mountedSource(remote) ?: return false
    return !rpc("operations/mkdir", JSONObject().put("fs", fs).put("remote", path)).has("error")
  }

  fun deleteItem(remote: String, path: String, isDir: Boolean): Boolean {
    val fs = mountedSource(remote) ?: return false
    val endpoint = if (isDir) "operations/purge" else "operations/deletefile"
    return !rpc(endpoint, JSONObject().put("fs", fs).put("remote", path)).has("error")
  }

  /** Copies or moves a file or folder, within a remote or to another one. */
  fun transferItem(
    move: Boolean,
    srcRemote: String,
    srcPath: String,
    dstRemote: String,
    dstPath: String,
    isDir: Boolean
  ): Boolean {
    val srcFs = mountedSource(srcRemote) ?: return false
    val dstFs = mountedSource(dstRemote) ?: return false
    val command = if (move) "move" else "copy"
    val res = if (isDir) {
      rpc(
        "sync/$command",
        JSONObject()
          .put("srcFs", joinFs(srcFs, srcPath))
          .put("dstFs", joinFs(dstFs, dstPath))
          .put("createEmptySrcDirs", true)
          // Read by sync/move only.
          .put("deleteEmptySrcDirs", true)
      )
    } else {
      rpc(
        "operations/${command}file",
        JSONObject().put("srcFs", srcFs).put("srcRemote", srcPath).put("dstFs", dstFs).put("dstRemote", dstPath)
      )
    }
    return !res.has("error")
  }

  /** Null when the search failed, so callers can tell an error from no matches. */
  fun searchFiles(remote: String, query: String): JSONArray? {
    val qClean = query.trim()
    if (qClean.length < 2 || '/' in qClean) {
      return JSONArray()
    }

    val fs = mountedSource(remote) ?: return null
    val params = JSONObject()
      .put("fs", fs)
      .put("remote", "")
      .put("opt", JSONObject().put("recurse", true).put("maxDepth", 3))
    // Without it every file three levels deep came back to be filtered here. Folders are still
    // all listed, since a match may lie below them, so the name check below stays.
    params.put(
      "_filter",
      JSONObject()
        .put("IncludeRule", JSONArray().put(containsGlob(qClean)))
        .put("IgnoreCase", true)
    )

    val res = rpc("operations/list", params)
    if (res.has("error")) return null
    val allList = res.optJSONArray("list") ?: JSONArray()
    val filtered = JSONArray()

    for (i in 0 until allList.length()) {
      val item = allList.optJSONObject(i) ?: continue
      val name = item.optString("Name", "")
      if (name.contains(qClean, ignoreCase = true)) {
        filtered.put(item)
        if (filtered.length() >= 100) break
      }
    }
    return filtered
  }

  private val mainHandler = Handler(Looper.getMainLooper())

  // Thumbnails and players open and close one document after another; waiting before the
  // service stops keeps it from being restarted, with its notification, for each of them.
  private const val DOCUMENT_IDLE_STOP_MS = 30_000L
  private val stopIdleService = Runnable {
    if (activeHandleCount.get() == 0) {
      appContext?.let { RcloneKeepAliveService.stopService(it, false) }
    }
  }

  private fun stopServiceWhenIdle() {
    mainHandler.removeCallbacks(stopIdleService)
    mainHandler.postDelayed(stopIdleService, DOCUMENT_IDLE_STOP_MS)
  }

  private val shortcutDebounceRunnable = Runnable {
    appContext?.let { updateAppShortcutsInternal(it) }
  }

  fun updateAppShortcuts(context: Context? = null) {
    if (context != null) appContext = context.applicationContext
    mainHandler.removeCallbacks(shortcutDebounceRunnable)
    mainHandler.postDelayed(shortcutDebounceRunnable, 400L)
  }

  private fun updateAppShortcutsInternal(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
      try {
        val shortcutManager = context.getSystemService(ShortcutManager::class.java) ?: return
        val roots = getSafRoots()
        val shortcuts = mutableListOf<ShortcutInfo>()

        val nautilusIntent = Intent(context, MainActivity::class.java).apply {
          action = Intent.ACTION_VIEW
          putExtra("route", "nautilus")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }

        val nautilusShortcut = ShortcutInfo.Builder(context, "shortcut_nautilus")
          .setShortLabel(context.getString(R.string.shortcut_file_manager_short))
          .setLongLabel(context.getString(R.string.shortcut_file_manager_long))
          .setIcon(Icon.createWithResource(context, R.drawable.ic_folder_manager))
          .setIntent(nautilusIntent)
          .setRank(0)
          .build()

        shortcuts.add(nautilusShortcut)

        for ((index, root) in roots.take(3).withIndex()) {
          val shortcut = ShortcutInfo.Builder(context, "saf_remote_${root.remoteName}")
            .setShortLabel(root.remoteName)
            .setLongLabel(context.getString(R.string.shortcut_open_remote, root.remoteName))
            .setIcon(Icon.createWithResource(context, R.mipmap.ic_launcher))
            .setIntent(browseIntent(Intent.ACTION_VIEW, rootUri(context, root.remoteName), Root.MIME_TYPE_ITEM))
            .setRank(index + 1)
            .build()

          shortcuts.add(shortcut)
        }

        shortcutManager.dynamicShortcuts = shortcuts
      } catch (e: Exception) {
        Logger.error("updateAppShortcuts error: ${e.message}")
      }
    }
  }

  private fun rootUri(context: Context, remoteName: String): Uri =
    DocumentsContract.buildRootUri("${context.packageName}.documents", remoteName)

  private fun browseIntent(action: String, uri: Uri, mimeType: String): Intent = Intent(action).apply {
    setDataAndType(uri, mimeType)
    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
  }

  /** Shows a root or folder of a documents provider in the system's file manager. */
  private fun browse(context: Context, uri: Uri, mimeType: String): Boolean {
    // Some devices' file managers only answer the second one.
    for (action in listOf(Intent.ACTION_VIEW, "android.provider.action.BROWSE")) {
      try {
        context.startActivity(browseIntent(action, uri, mimeType))
        return true
      } catch (_: ActivityNotFoundException) {
      } catch (e: SecurityException) {
        Logger.warn("The file manager refused $uri: ${e.message}")
      }
    }
    return false
  }

  @JvmStatic
  @Keep
  fun openSafRemote(remoteName: String): Boolean {
    val ctx = appContext ?: return false
    return browse(ctx, rootUri(ctx, remoteName), Root.MIME_TYPE_ITEM)
  }

  @JvmStatic
  @Keep
  fun openLocalPath(path: String): Boolean {
    val ctx = appContext ?: return false
    val documentId = externalStorageDocumentId(path) ?: return false
    val uri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", documentId)
    return browse(ctx, uri, Document.MIME_TYPE_DIR)
  }
}
