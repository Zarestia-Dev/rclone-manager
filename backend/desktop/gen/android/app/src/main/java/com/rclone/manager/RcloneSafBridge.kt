package com.rclone.manager

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.graphics.drawable.Icon
import android.os.Build
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Base64
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject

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

data class SafRootItem(
  val remoteName: String,
  val source: String,
  val mountPoint: String
)

object RcloneSafBridge {

  @JvmStatic
  @androidx.annotation.Keep
  fun installUpdateApk(path: String): Int {
    val context = appContext ?: return -1
    return RcloneAppUpdater.install(context, path)
  }

  /**
   * Set by Rust before it asks Tauri to exit. From then on the activity's destruction is
   * final, so the Rust window is no longer preserved for keep-alive and Tauri's event loop
   * can end the process. Back and swipe-away never set it.
   */
  @Volatile
  var quitRequested = false
    private set

  @JvmStatic
  @androidx.annotation.Keep
  fun requestQuit() {
    quitRequested = true
    appContext?.let { context ->
      // A started service outliving the process would be restarted by START_STICKY.
      RcloneKeepAliveService.stopService(context, true)
      context.stopService(Intent(context, RcloneKeepAliveService::class.java))
    }
    MainActivity.finishForQuit()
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
      android.system.Os.setenv("HOME", configPath, true)
      android.system.Os.setenv("XDG_CONFIG_HOME", configPath, true)
      android.system.Os.setenv("XDG_CACHE_HOME", cachePath, true)
      android.system.Os.setenv("TMPDIR", cachePath, true)
      android.system.Os.setenv("TMP", cachePath, true)
      // The Go runtime reads this when it loads. Without a limit its heap keeps growing until
      // Android's low memory killer ends the process.
      if (System.getenv("GOMEMLIMIT") == null) {
        android.system.Os.setenv("GOMEMLIMIT", "384MiB", true)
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
  @androidx.annotation.Keep
  fun setScheduleWakeup(atMillis: Long) {
    val ctx = appContext ?: return
    try {
      val alarms = ctx.getSystemService(android.app.AlarmManager::class.java) ?: return
      val wakeup = android.app.PendingIntent.getBroadcast(
        ctx,
        0,
        Intent(ctx, SafBootReceiver::class.java).setAction(SafBootReceiver.ACTION_SCHEDULE_WAKEUP),
        android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
      )
      if (atMillis <= 0) {
        alarms.cancel(wakeup)
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarms.canScheduleExactAlarms()) {
        alarms.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, atMillis, wakeup)
      } else {
        alarms.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, atMillis, wakeup)
      }
    } catch (e: Throwable) {
      Logger.error("Failed to set the schedule wakeup: ${e.message}")
    }
  }

  @JvmStatic
  @androidx.annotation.Keep
  fun setVaultLocked(locked: Boolean) {
    RcloneKeepAliveService.setVaultLocked(locked)
  }

  /** Called by the backend while a folder watcher has changes waiting for their run. */
  @JvmStatic
  @androidx.annotation.Keep
  fun setWatchPending(pending: Boolean) {
    RcloneKeepAliveService.setWatchPending(pending)
  }

  @JvmStatic
  @androidx.annotation.Keep
  fun setStartOnBoot(startOnBoot: Boolean) {
    val ctx = appContext ?: return
    // Called every few seconds while jobs run, so the choice is written only when it changes.
    val prefs = ctx.getSharedPreferences(BOOT_PREFS_NAME, Context.MODE_PRIVATE)
    if (!prefs.contains(KEY_START_ON_BOOT) || prefs.getBoolean(KEY_START_ON_BOOT, false) != startOnBoot) {
      prefs.edit().putBoolean(KEY_START_ON_BOOT, startOnBoot).apply()
    }
  }

  @JvmStatic
  @androidx.annotation.Keep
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
  @androidx.annotation.Keep
  fun isAppInForeground(): Boolean = MainActivity.isInForeground()

  @JvmStatic
  @androidx.annotation.Keep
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
      android.os.Process.killProcess(android.os.Process.myPid())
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

  private val activeHandleCount = java.util.concurrent.atomic.AtomicInteger(0)
  // Handles opened for writing: their files upload after they are closed.
  private val writeHandles = java.util.concurrent.ConcurrentHashMap.newKeySet<Long>()
  // One thread polls the pending uploads, so a close never races a poll that is ending.
  private val uploadPoller = java.util.concurrent.Executors.newSingleThreadScheduledExecutor()
  // The next poll; touched only on the poller thread.
  private var nextUploadPoll: java.util.concurrent.ScheduledFuture<*>? = null
  private const val UPLOAD_POLL_MS = 5_000L

  @JvmStatic
  fun getActiveHandleCount(): Int = activeHandleCount.get()

  /**
   * The documents provider calls this before every operation. The native part is cheap once
   * librclone is ready and starts it again after the engine finalized it, so it runs every time
   * and needs no lock; only the shortcut update, an IPC to the system, is done once.
   */
  @JvmStatic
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

  @JvmStatic
  @androidx.annotation.Keep
  fun isNetworkMetered(): Boolean {
    val ctx = appContext ?: return false
    return try {
      val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager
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
  @androidx.annotation.Keep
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
  @androidx.annotation.Keep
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
  @androidx.annotation.Keep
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

  private fun notifyVfsCreated(result: JSONObject?, fs: String) {
    if (result?.optBoolean("created_vfs") != true) return
    persistLazyMount(fs)
    try {
      nativeNotifyVfsCreated(fs)
    } catch (e: Throwable) {
      Logger.error("notifyVfsCreated failed for $fs: ${e.message}")
    }
  }

  private fun persistLazyMount(fs: String) {
    try {
      val colonPosition = fs.indexOf(':')
      if (colonPosition < 0) return
      val remote = fs.substring(0, colonPosition).trim()
      if (remote.isEmpty()) return
      loadMountedRemotesIfNeeded()
      if (cachedSafRoots.any { it.remoteName == remote }) return
      val ctx = appContext ?: return
      val prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val existing =
        try {
          JSONArray(prefs.getString(KEY_MOUNTED_REMOTES, "[]") ?: "[]")
        } catch (e: Throwable) {
          JSONArray()
        }
      existing.put(JSONObject().put("fs", fs).put("mount_point", "saf://$remote"))
      updateMountedRemotesInternal(existing.toString(), saveToPrefs = true)
    } catch (e: Throwable) {
      Logger.error("persistLazyMount failed for $fs: ${e.message}")
    }
  }

  private const val PREFS_NAME = "rclone_saf_prefs"
  private const val KEY_MOUNTED_REMOTES = "mounted_remotes"

  private val rootsLock = Any()
  @Volatile
  private var isMountedRemotesLoaded = false
  @Volatile
  private var cachedSafRoots: List<SafRootItem> = emptyList()

  fun getSafSource(remoteName: String): String {
    val cleanName = remoteName.trim().trimEnd(':')
    // The file manager may open a document directly after the process restarted, before it
    // asks for the roots; without the stored mounts a "remote:subdir" mount would resolve to
    // the remote's top level.
    loadMountedRemotesIfNeeded()
    val item = cachedSafRoots.find { it.remoteName == cleanName }
    return if (item != null && item.source.isNotEmpty()) item.source else "$cleanName:"
  }

  private fun loadMountedRemotesIfNeeded() {
    if (isMountedRemotesLoaded) return
    val ctx = appContext ?: return
    synchronized(rootsLock) {
      if (isMountedRemotesLoaded) return
      try {
        val prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val jsonStr = prefs.getString(KEY_MOUNTED_REMOTES, "[]") ?: "[]"
        updateMountedRemotesInternal(jsonStr, saveToPrefs = false)
      } catch (e: Exception) {
        Logger.error("loadMountedRemotesIfNeeded error: ${e.message}")
      }
    }
  }

  /** The mounts stored by [updateMountedRemotes], read by the backend when it starts again. */
  @JvmStatic
  @androidx.annotation.Keep
  fun storedMountedRemotes(): String {
    val ctx = appContext ?: return "[]"
    return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY_MOUNTED_REMOTES, "[]") ?: "[]"
  }

  @JvmStatic
  @androidx.annotation.Keep
  fun updateMountedRemotes(jsonPayload: String) {
    updateMountedRemotesInternal(jsonPayload, saveToPrefs = true)
  }

  private fun updateMountedRemotesInternal(jsonPayload: String, saveToPrefs: Boolean) {
    try {
      val arr = JSONArray(jsonPayload)
      val newRoots = mutableListOf<SafRootItem>()
      for (i in 0 until arr.length()) {
        val item = arr.opt(i)
        if (item is JSONObject) {
          val fs = item.optString("fs", "").trim()
          val mountPoint = item.optString("mount_point", "").trim()
          val remoteName = if (mountPoint.startsWith("saf://")) {
            mountPoint.substringAfter("saf://")
          } else {
            fs.substringBefore(':')
          }
          if (remoteName.isNotEmpty()) {
            val source = if (fs.isNotEmpty()) fs else "$remoteName:"
            newRoots.add(SafRootItem(remoteName = remoteName, source = source, mountPoint = if (mountPoint.isNotEmpty()) mountPoint else "saf://$remoteName"))
          }
        } else if (item is String) {
          val name = item.trim().trimEnd(':')
          if (name.isNotEmpty()) {
            newRoots.add(SafRootItem(remoteName = name, source = "$name:", mountPoint = "saf://$name"))
          }
        }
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
    return try {
      loadMountedRemotesIfNeeded()
      cachedSafRoots
    } catch (e: Throwable) {
      Logger.error("getSafRoots error: ${e.message}")
      emptyList()
    }
  }

  /** Null when the listing failed, so callers can tell an error from an empty directory. */
  fun listDirectory(remote: String, path: String): JSONArray? {
    val fs = getSafSource(remote)
    val params = JSONObject().put("fs", fs).put("remote", path)
    val res = rpc("vfs/stream/list", params)
    notifyVfsCreated(res, fs)
    if (res.has("error")) return null
    return res.optJSONArray("list") ?: JSONArray()
  }

  fun getFileInfo(remote: String, path: String): JSONObject? {
    val fs = getSafSource(remote)
    val params = JSONObject().put("fs", fs).put("remote", path)
    val res = rpc("vfs/stream/stat", params)
    notifyVfsCreated(res, fs)
    return res.optJSONObject("item")
  }

  fun openVfsFile(remote: String, path: String, mode: String): JSONObject? {
    val fs = getSafSource(remote)
    val params = JSONObject().put("fs", fs).put("remote", path).put("mode", mode)
    val res = rpc("vfs/stream/open", params)
    notifyVfsCreated(res, fs)
    if (res.has("handle_id")) {
      activeHandleCount.incrementAndGet()
      if (mode.contains('w')) writeHandles.add(res.optLong("handle_id"))
      mainHandler.removeCallbacks(stopIdleService)
      appContext?.let { RcloneKeepAliveService.startForDocuments(it) }
      RcloneKeepAliveService.refreshLocks()
      return res
    }
    return null
  }

  fun readVfsFile(handleId: Long, offset: Long, count: Int, destination: ByteArray): Int {
    if (isLibraryLoaded) {
      return nativeVfsRead(handleId, offset, count, destination)
    }
    return -1
  }

  fun writeVfsFile(handleId: Long, offset: Long, source: ByteArray, count: Int): Int {
    if (isLibraryLoaded) {
      return nativeVfsWrite(handleId, offset, count, source)
    }
    return -1
  }

  fun closeVfsFile(handleId: Long): Boolean {
    val params = JSONObject().put("handle_id", handleId)
    val res = rpc("vfs/stream/close", params)
    if (activeHandleCount.decrementAndGet() <= 0) {
      activeHandleCount.set(0)
      mainHandler.removeCallbacks(stopIdleService)
      mainHandler.postDelayed(stopIdleService, DOCUMENT_IDLE_STOP_MS)
    }
    if (writeHandles.remove(handleId)) watchPendingUploads()
    RcloneKeepAliveService.refreshLocks()
    return res.optBoolean("success", true)
  }

  // The VFS uploads a written file a few seconds after it is closed. Until every upload is done,
  // the service keeps the device awake and does not stop.
  private fun watchPendingUploads() {
    uploadPoller.execute { pollPendingUploads() }
  }

  private fun pollPendingUploads() {
    nextUploadPoll?.cancel(false)
    nextUploadPoll = null
    // A failed call reads as not busy, so a broken bridge cannot keep the device awake.
    val pending = rpc("vfs/stream/busy").optBoolean("busy", false)
    RcloneKeepAliveService.setUploadsPending(pending)
    if (pending) {
      nextUploadPoll = uploadPoller.schedule(
        { pollPendingUploads() },
        UPLOAD_POLL_MS,
        java.util.concurrent.TimeUnit.MILLISECONDS
      )
    } else if (activeHandleCount.get() <= 0) {
      mainHandler.removeCallbacks(stopIdleService)
      mainHandler.postDelayed(stopIdleService, DOCUMENT_IDLE_STOP_MS)
    }
  }

  fun createDirectory(remote: String, path: String): Boolean {
    val fs = getSafSource(remote)
    val params = JSONObject().put("fs", fs).put("remote", path)
    val res = rpc("operations/mkdir", params)
    return !res.has("error")
  }

  fun deleteItem(remote: String, path: String, isDir: Boolean): Boolean {
    val fs = getSafSource(remote)
    val endpoint = if (isDir) "operations/purge" else "operations/deletefile"
    val params = JSONObject().put("fs", fs).put("remote", path)
    val res = rpc(endpoint, params)
    return !res.has("error")
  }

  fun renameItem(remote: String, srcPath: String, dstPath: String, isDir: Boolean): Boolean {
    val fs = getSafSource(remote)
    val endpoint = if (isDir) "sync/move" else "operations/movefile"
    val params = if (isDir) {
      JSONObject()
        .put("srcFs", if (srcPath.isEmpty()) fs else "$fs/$srcPath")
        .put("dstFs", if (dstPath.isEmpty()) fs else "$fs/$dstPath")
        .put("createEmptySrcDirs", true)
        .put("deleteEmptySrcDirs", true)
    } else {
      JSONObject()
        .put("srcFs", fs)
        .put("srcRemote", srcPath)
        .put("dstFs", fs)
        .put("dstRemote", dstPath)
    }
    val res = rpc(endpoint, params)
    return !res.has("error")
  }

  fun copyItem(
    srcRemoteName: String,
    srcPath: String,
    dstRemoteName: String,
    dstPath: String,
    isDir: Boolean
  ): Boolean {
    val srcFs = getSafSource(srcRemoteName)
    val dstFs = getSafSource(dstRemoteName)
    val endpoint = if (isDir) "sync/copy" else "operations/copyfile"
    val params = if (isDir) {
      JSONObject()
        .put("srcFs", if (srcPath.isEmpty()) srcFs else "$srcFs/$srcPath")
        .put("dstFs", if (dstPath.isEmpty()) dstFs else "$dstFs/$dstPath")
    } else {
      JSONObject()
        .put("srcFs", srcFs)
        .put("srcRemote", srcPath)
        .put("dstFs", dstFs)
        .put("dstRemote", dstPath)
    }
    val res = rpc(endpoint, params)
    return !res.has("error")
  }

  fun moveItemAcrossRemotes(
    srcRemoteName: String,
    srcPath: String,
    dstRemoteName: String,
    dstPath: String,
    isDir: Boolean
  ): Boolean {
    val srcFs = getSafSource(srcRemoteName)
    val dstFs = getSafSource(dstRemoteName)
    val endpoint = if (isDir) "sync/move" else "operations/movefile"
    val params = if (isDir) {
      JSONObject()
        .put("srcFs", if (srcPath.isEmpty()) srcFs else "$srcFs/$srcPath")
        .put("dstFs", if (dstPath.isEmpty()) dstFs else "$dstFs/$dstPath")
        .put("deleteEmptySrcDirs", true)
    } else {
      JSONObject()
        .put("srcFs", srcFs)
        .put("srcRemote", srcPath)
        .put("dstFs", dstFs)
        .put("dstRemote", dstPath)
    }
    val res = rpc(endpoint, params)
    return !res.has("error")
  }

  /** Null when the search failed, so callers can tell an error from no matches. */
  fun searchFiles(remote: String, query: String): JSONArray? {
    val qClean = query.trim()
    if (qClean.length < 2 || '/' in qClean) {
      return JSONArray()
    }

    val fs = getSafSource(remote)
    val params = JSONObject()
      .put("fs", fs)
      .put("remote", "")
    val opt = JSONObject()
      .put("recurse", true)
      .put("maxDepth", 3)
    params.put("opt", opt)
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

  private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())

  // Thumbnails and players open and close one document after another; waiting before the
  // service stops keeps it from being restarted, with its notification, for each of them.
  private const val DOCUMENT_IDLE_STOP_MS = 30_000L
  private val stopIdleService = Runnable {
    if (activeHandleCount.get() <= 0) {
      appContext?.let { RcloneKeepAliveService.stopService(it, false) }
    }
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
        val authority = "${context.packageName}.documents"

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
          val rootUri = DocumentsContract.buildRootUri(authority, root.remoteName)
          val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(rootUri, "vnd.android.document/root")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
          }

          val shortcut = ShortcutInfo.Builder(context, "saf_remote_${root.remoteName}")
            .setShortLabel(root.remoteName)
            .setLongLabel(context.getString(R.string.shortcut_open_remote, root.remoteName))
            .setIcon(Icon.createWithResource(context, R.mipmap.ic_launcher))
            .setIntent(intent)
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

  @JvmStatic
  @androidx.annotation.Keep
  fun openSafRemote(remoteName: String): Boolean {
    val cleanRemote = remoteName.trim()
    if (cleanRemote.isEmpty()) {
      Logger.warn("openSafRemote called with empty remoteName, ignoring")
      return false
    }
    val ctx = appContext ?: return false
    return try {
      val authority = "${ctx.packageName}.documents"
      val rootUri = DocumentsContract.buildRootUri(authority, cleanRemote)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(rootUri, DocumentsContract.Root.MIME_TYPE_ITEM)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(intent)
      true
    } catch (e: Exception) {
      Logger.error("openSafRemote failed: ${e.message}")
      false
    }
  }

  @JvmStatic
  @androidx.annotation.Keep
  fun openLocalPath(path: String): Boolean {
    val ctx = appContext ?: return false
    val cleanPath = path.trim()
    if (cleanPath.isEmpty()) return false

    val file = java.io.File(cleanPath)

    // Strategy 1: ExternalStorageProvider via DocumentsContract
    // Standard external storage paths on Android are "/storage/emulated/0/..." or "/sdcard/..."
    try {
      val relPath = when {
        cleanPath.startsWith("/storage/emulated/0/") -> cleanPath.removePrefix("/storage/emulated/0/")
        cleanPath.startsWith("/storage/emulated/0") -> cleanPath.removePrefix("/storage/emulated/0")
        cleanPath.startsWith("/sdcard/") -> cleanPath.removePrefix("/sdcard/")
        cleanPath.startsWith("/sdcard") -> cleanPath.removePrefix("/sdcard")
        else -> null
      }

      if (relPath != null) {
        val cleanRel = relPath.trim().trimStart('/')
        val docId = if (cleanRel.isEmpty()) "primary:" else "primary:$cleanRel"
        val docUri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", docId)

        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(docUri, DocumentsContract.Document.MIME_TYPE_DIR)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (intent.resolveActivity(ctx.packageManager) != null) {
          ctx.startActivity(intent)
          return true
        }

        val browseIntent = Intent("android.provider.action.BROWSE").apply {
          data = docUri
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (browseIntent.resolveActivity(ctx.packageManager) != null) {
          ctx.startActivity(browseIntent)
          return true
        }
      }
    } catch (e: Exception) {
      Logger.warn("openLocalPath via DocumentsContract failed: ${e.message}")
    }

    // Strategy 2: FileProvider content URI with MIME_TYPE_DIR or resource/folder
    try {
      if (file.exists()) {
        val contentUri = FileProvider.getUriForFile(
          ctx,
          "${ctx.packageName}.fileprovider",
          file
        )
        val mimeType = if (file.isDirectory) DocumentsContract.Document.MIME_TYPE_DIR else "resource/folder"
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(contentUri, mimeType)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (intent.resolveActivity(ctx.packageManager) != null) {
          ctx.startActivity(intent)
          return true
        }

        val wildcardIntent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(contentUri, "*/*")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (wildcardIntent.resolveActivity(ctx.packageManager) != null) {
          ctx.startActivity(wildcardIntent)
          return true
        }
      }
    } catch (e: Exception) {
      Logger.warn("openLocalPath via FileProvider failed: ${e.message}")
    }

    // Strategy 3: Fallback to primary root in DocumentsUI if on external storage
    try {
      val rootUri = DocumentsContract.buildRootUri("com.android.externalstorage.documents", "primary")
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(rootUri, DocumentsContract.Root.MIME_TYPE_ITEM)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(intent)
      return true
    } catch (e: Exception) {
      Logger.error("openLocalPath all strategies failed: ${e.message}")
    }

    return false
  }
}
