package com.rclone.manager

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.os.Build
import android.os.PowerManager
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.content.res.ResourcesCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.lang.ref.WeakReference
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** A safe file name for shared text, from the share's subject when it has one. */
internal fun sharedTextFileName(subject: String?): String {
  val base = subject.orEmpty()
    .replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ")
    .replace(Regex("\\s+"), " ")
    .trim()
    .trim('.')
    .take(100)
    .trim()
  return "${base.ifEmpty { "Shared text" }}.txt"
}

class MainActivity : TauriActivity() {

  companion object {
    @Volatile
    var sAppWebView: WebView? = null
    @Volatile
    var lastActivityId: Int = 0
    @Volatile
    private var current: WeakReference<MainActivity>? = null

    /** Whether the user is looking at the app: its activity is in front, with the screen on. */
    fun isInForeground(): Boolean =
      current?.get()?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true

    // Kept outside the activity: the page holds on to the bridge object it loaded with, which
    // a newer activity may have replaced since.
    private val pendingSharedPaths = mutableListOf<String>()
    private var pendingRoute: String? = null
    /** Set while the system picker of an upload is open, so a second request waits for it. */
    @Volatile
    private var uploadPickOpen = false
    private val shareExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "ShareIntentHandler").apply { isDaemon = true }
    }

    /**
     * Tauri's plugins keep the activity they were loaded with, which a newer one may have
     * replaced since, so its own finish would miss the activity hosting the window. Returns
     * false when no activity exists.
     */
    fun finishForQuit(): Boolean {
      val activity = current?.get() ?: return false
      activity.runOnUiThread { activity.finishAndRemoveTask() }
      return true
    }
  }

  // Reference to the WebView so we can evaluateJavascript from non-UI callbacks
  private var appWebView: WebView? = null

  // The system pickers of an upload. With an engine on another computer, the app's file browser
  // lists that computer's disk, so the files of this device are chosen here instead.
  private val pickUploadFilesLauncher =
    registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
      copyUploadPick(uris.size) { uris.mapNotNull { resolveContentUri(it) } }
    }
  private val pickUploadFolderLauncher =
    registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
      copyUploadPick(if (tree == null) 0 else 1) { tree?.let { copyDocumentTree(it) }.orEmpty() }
    }

  // Android refuses without a dialog once the user chose "Don't ask again", and then only the
  // app's settings grant the permission. A refusal in the dialog itself opens nothing.
  private var storageRefusedBefore = false
  private val storagePermissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
      val permission = Manifest.permission.WRITE_EXTERNAL_STORAGE
      if (granted[permission] == false && !storageRefusedBefore && !shouldShowRequestPermissionRationale(permission)) {
        startActivity(settingsIntent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS))
      }
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    val nightMode = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
    applyBarIcons(isDark = nightMode == Configuration.UI_MODE_NIGHT_YES)

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val webView = appWebView
        if (webView == null) {
          moveTaskToBack(true)
          return
        }
        // The page answers "false" when it closed or left something itself.
        webView.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('android-back',{cancelable:true}))"
        ) { if (it != "false") moveTaskToBack(true) }
      }
    })

    RcloneSafBridge.ensureInitialized(applicationContext)

    if (savedInstanceState == null) {
      requestNotificationPermission()
      // A window that outlived its activity may still be uploading these.
      if (sAppWebView == null) sharedFilesDir().deleteRecursively()
    }

    super.onCreate(savedInstanceState)
    current = WeakReference(this)

    val cached = sAppWebView
    if (cached != null) {
      // The Rust window outlived its activity; report its id so tao and wry keep addressing it.
      id = lastActivityId
      Logger.info("MainActivity: Re-attaching cached WebView to newly created Activity")
      (cached.parent as? ViewGroup)?.removeView(cached)
      setContentView(cached)
      appWebView = cached
      updateCachedWebView(resources.configuration)
      cached.addJavascriptInterface(this, "__rclone__")
      cached.onResume()
      cached.resumeTimers()
    }
    lastActivityId = id

    handleShareIntent(intent)
    handleRouteIntent(intent)
  }

  // The Rust window and WebView outlive this activity until the user quits: Tauri creates its
  // window once per process, so without it a later activity would stay blank. tao and wry only
  // keep them when the destruction looks like a config change.
  private fun preservesRustWindow(): Boolean = !RcloneSafBridge.quitRequested

  override fun isChangingConfigurations(): Boolean =
    preservesRustWindow() || super.isChangingConfigurations()

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    updateCachedWebView(newConfig)
  }

  // A WebView keeps the context of the activity it was created in, and Android stops updating
  // that one when it is destroyed. A carried-over page would stay in the old light or dark mode.
  private fun updateCachedWebView(config: Configuration) {
    val webView = appWebView ?: return
    if (webView.context === this) return
    @Suppress("DEPRECATION")
    webView.resources.updateConfiguration(config, resources.displayMetrics)
    // The page's mode comes from the theme, which keeps its old values until it is rebased.
    ResourcesCompat.ThemeCompat.rebase(webView.context.theme)
    webView.dispatchConfigurationChanged(config)
  }

  override fun onPause() {
    super.onPause()
    // Hides the page, which fires visibilitychange and slows the status polling, without
    // pausing JavaScript. Wry only does this for the WebView it created, not for one that
    // was carried over from an earlier activity.
    appWebView?.onPause()
    // Work the page started must not stall while the service keeps the process alive.
    if (!RcloneKeepAliveService.isRunning()) {
      appWebView?.pauseTimers()
    }
  }

  override fun onResume() {
    super.onResume()
    appWebView?.onResume()
    appWebView?.resumeTimers()
    RcloneKeepAliveService.showNotificationOnceAllowed()
  }

  override fun onDestroy() {
    if (current?.get() === this) current = null
    // Swiped away together with the open picker, which then never answers.
    if (isFinishing && uploadPickOpen) endUploadPick()
    appWebView?.removeJavascriptInterface("__rclone__")
    if (preservesRustWindow()) {
      Logger.info("MainActivity: Detaching the WebView for the next activity")
      (appWebView?.parent as? ViewGroup)?.removeView(appWebView)
      appWebView = null
      super.onDestroy()
      return
    }
    appWebView = null
    sAppWebView = null
    super.onDestroy()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    handleShareIntent(intent)
    handleRouteIntent(intent)
  }

  private fun handleRouteIntent(intent: Intent?) {
    val route = intent?.getStringExtra("route") ?: return
    intent.removeExtra("route")
    synchronized(pendingSharedPaths) {
      pendingRoute = route
    }
    dispatchPageEvent("android-navigate-route", "{route:${JSONObject.quote(route)}}")
  }

  /**
   * Called by WryActivity when the WebView is created.
   * We register our @JavascriptInterface bridge here as `window.__rclone__`.
   */
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    sAppWebView = webView
    appWebView = webView
    // White by default, which flashes on a dark screen until the page is drawn.
    webView.setBackgroundColor(getColor(R.color.window_background))
    webView.addJavascriptInterface(this, "__rclone__")
  }

  // ---------------------------------------------------------------------------
  // Share Receiver
  // ---------------------------------------------------------------------------

  /**
   * Handles what other apps share: copies it into the cache off the main thread, then queues
   * the copies for the page and tells it.
   */
  private fun handleShareIntent(intent: Intent?) {
    val action = intent?.action ?: return
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return

    val uris = mutableListOf<Uri>()

    if (action == Intent.ACTION_SEND) {
      val uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
      if (uri != null) {
        uris.add(uri)
      } else {
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        if (text != null) {
          intent.action = null
          // Shared text arrives as a text file, which can be uploaded like any shared file.
          val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
          shareExecutor.execute { queueSharedFiles(listOfNotNull(saveSharedText(text, subject))) }
          return
        }
      }
    } else {
      IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { uris.addAll(it) }
    }

    // Galleries put the shared items here, sometimes only here.
    val clipData = intent.clipData
    if (clipData != null) {
      for (i in 0 until clipData.itemCount) {
        val itemUri = clipData.getItemAt(i).uri
        if (itemUri != null && !uris.contains(itemUri)) {
          uris.add(itemUri)
        }
      }
    }

    // A recreated activity gets the same intent again.
    intent.action = null

    shareExecutor.execute { queueSharedFiles(uris.mapNotNull { resolveContentUri(it) }) }
  }

  private fun queueSharedFiles(paths: List<String>) {
    if (paths.isEmpty()) return
    synchronized(pendingSharedPaths) {
      pendingSharedPaths.addAll(paths)
    }
    dispatchPageEvent("android-share-files", "{paths:${JSONArray(paths)}}")
  }

  private fun saveSharedText(text: String, subject: String?): String? {
    return try {
      val name = sharedTextFileName(subject)
      val target = getUniqueDestinationFile(sharedFilesDir(), name)
      target.writeText(text)
      target.absolutePath
    } catch (e: Exception) {
      Logger.error("saveSharedText failed: ${e.message}")
      null
    }
  }

  /**
   * Copies a content:// URI into the app-private cache and returns the absolute path. The copy
   * keeps the modification time the provider reports, which an upload carries to the remote.
   */
  private fun resolveContentUri(uri: Uri): String? {
    var destFile: File? = null
    return try {
      contentResolver.openInputStream(uri)?.use { input ->
        val (rawName, modified) = queryDocumentInfo(uri)
        val cleanName = File(rawName ?: "shared_file").name.ifBlank { "shared_file" }
        val target = getUniqueDestinationFile(sharedFilesDir(), cleanName)
        destFile = target
        FileOutputStream(target).use { output -> input.copyTo(output) }
        modified?.let { target.setLastModified(it) }
        target.absolutePath
      }
    } catch (e: Exception) {
      destFile?.delete()
      Logger.error("resolveContentUri failed: ${e.message}")
      null
    }
  }

  private fun getUniqueDestinationFile(destDir: File, fileName: String): File {
    val file = File(destDir, fileName)
    if (!file.exists()) return file

    val dotIndex = fileName.lastIndexOf('.')
    val name = if (dotIndex > 0) fileName.substring(0, dotIndex) else fileName
    val ext = if (dotIndex > 0) fileName.substring(dotIndex) else ""
    return File(destDir, "${name}_${System.nanoTime()}$ext")
  }

  /** The name and modification time (milliseconds) a provider reports for a URI, when it does. */
  private fun queryDocumentInfo(uri: Uri): Pair<String?, Long?> {
    var name: String? = null
    var modified: Long? = null
    if (uri.scheme == "content") {
      contentResolver.query(uri, null, null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (nameColumn >= 0) name = cursor.getString(nameColumn)
          // Documents report milliseconds; media shared from a gallery reports seconds.
          val documentColumn = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
          val mediaColumn = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED)
          modified = when {
            documentColumn >= 0 && !cursor.isNull(documentColumn) -> cursor.getLong(documentColumn)
            mediaColumn >= 0 && !cursor.isNull(mediaColumn) -> cursor.getLong(mediaColumn) * 1000
            else -> null
          }?.takeIf { it > 0 }
        }
      }
    }
    return (name ?: uri.lastPathSegment?.substringAfterLast('/')) to modified
  }

  /**
   * Copies the `picked` items the user chose for an upload into the share cache on the share
   * thread. The page hears first that copying started, then which copies exist and how many of
   * the picked items failed. Nothing picked (the picker was closed) ends at once.
   */
  private fun copyUploadPick(picked: Int, copy: () -> List<String>) {
    if (picked == 0) return endUploadPick()
    uploadPickOpen = false
    notifyUploadPick("{stage:\"copying\",count:$picked}")
    shareExecutor.execute {
      val paths = try {
        copy()
      } catch (e: Exception) {
        Logger.error("Copying picked upload files failed: ${e.message}")
        emptyList()
      }
      notifyUploadPick("{stage:\"done\",paths:${JSONArray(paths)},failed:${picked - paths.size}}")
    }
  }

  /**
   * Copies a picked folder with its subfolders, empty ones included, into the share cache.
   * Nothing of it remains when any of its files cannot be copied.
   */
  private fun copyDocumentTree(tree: Uri): List<String> {
    val rootId = DocumentsContract.getTreeDocumentId(tree)
    val rootName = safeDocumentName(queryDocumentInfo(DocumentsContract.buildDocumentUriUsingTree(tree, rootId)).first)
      ?: safeDocumentName(rootId.substringAfterLast(':').substringAfterLast('/'))
      ?: "folder"
    val target = getUniqueDestinationFile(sharedFilesDir(), rootName)
    return try {
      copyDocumentChildren(tree, rootId, target)
      listOf(target.absolutePath)
    } catch (e: Exception) {
      Logger.error("copyDocumentTree failed: ${e.message}")
      target.deleteRecursively()
      emptyList()
    }
  }

  private fun copyDocumentChildren(tree: Uri, parentId: String, target: File) {
    if (!target.mkdirs() && !target.isDirectory) throw IOException("Cannot create ${target.name}")
    val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
    val columns = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_LAST_MODIFIED,
    )
    data class Child(val id: String, val name: String, val isDir: Boolean, val modified: Long?)
    val entries = mutableListOf<Child>()
    contentResolver.query(children, columns, null, null, null)?.use { cursor ->
      while (cursor.moveToNext()) {
        val id = cursor.getString(0) ?: continue
        val name = safeDocumentName(cursor.getString(1)) ?: continue
        val isDir = cursor.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR
        val modified = if (cursor.isNull(3)) null else cursor.getLong(3).takeIf { it > 0 }
        entries.add(Child(id, name, isDir, modified))
      }
    } ?: throw IOException("Cannot list ${target.name}")
    for (entry in entries) {
      val child = File(target, entry.name)
      if (entry.isDir) {
        copyDocumentChildren(tree, entry.id, child)
      } else {
        val uri = DocumentsContract.buildDocumentUriUsingTree(tree, entry.id)
        val input = contentResolver.openInputStream(uri)
          ?: throw IOException("Cannot open ${entry.name}")
        input.use { source -> FileOutputStream(child).use { output -> source.copyTo(output) } }
        // The upload carries the file's own modification time, not the copy's.
        entry.modified?.let { child.setLastModified(it) }
      }
    }
  }

  /** A provider's display name as one file name, or null for none that can be one. */
  private fun safeDocumentName(name: String?): String? =
    name?.let { File(it).name }?.takeIf { it.isNotBlank() && it != "." && it != ".." }

  /** Ends a pick that brought nothing. */
  private fun endUploadPick() {
    uploadPickOpen = false
    notifyUploadPick("{stage:\"done\",paths:[],failed:0}")
  }

  private fun notifyUploadPick(detail: String) {
    dispatchPageEvent("android-upload-picked", detail)
  }

  /** Dispatches the CustomEvent `name` to the page; `detail` is a JavaScript expression. */
  private fun dispatchPageEvent(name: String, detail: String) {
    val js = "window.dispatchEvent(new CustomEvent('$name',{detail:$detail}))"
    // Between two activities the page runs this once it is shown again.
    val webView = appWebView ?: return
    webView.post { webView.evaluateJavascript(js, null) }
  }

  /** The cache folder shared and picked files are copied into, created when missing. */
  private fun sharedFilesDir(): File = File(cacheDir, "shared_files").also { it.mkdirs() }

  // ---------------------------------------------------------------------------
  // JS Bridge — called from Angular as window.__rclone__.<method>()
  // ---------------------------------------------------------------------------

  /**
   * Retrieves pending shared file paths queued during cold start,
   * returning them as a JSON array string and clearing the queue.
   */
  @JavascriptInterface
  fun getPendingSharedFiles(): String {
    synchronized(pendingSharedPaths) {
      if (pendingSharedPaths.isEmpty()) return "[]"
      val json = JSONArray(pendingSharedPaths).toString()
      pendingSharedPaths.clear()
      return json
    }
  }

  /**
   * Retrieves pending route queued during cold start (e.g. from App Shortcut),
   * returning the route string and clearing the pending route.
   */
  @JavascriptInterface
  fun getPendingRoute(): String {
    synchronized(pendingSharedPaths) {
      val route = pendingRoute ?: return ""
      pendingRoute = null
      return route
    }
  }

  /**
   * Opens the system picker for files (or one folder) of this device to upload, whichever engine
   * runs: it needs no storage permission and reaches every document provider. The page hears
   * `android-upload-picked` events: `copying` once the user chose, then `done` with the paths of
   * the copies, which it removes with [clearSharedFiles]. Returns false while a picker is open.
   */
  @JavascriptInterface
  fun pickUploadFiles(folder: Boolean): Boolean {
    val activity = current?.get() ?: this
    if (uploadPickOpen) return false
    uploadPickOpen = true
    activity.runOnUiThread {
      try {
        if (folder) activity.pickUploadFolderLauncher.launch(null)
        else activity.pickUploadFilesLauncher.launch(arrayOf("*/*"))
      } catch (e: Exception) {
        Logger.error("Cannot open the upload picker: ${e.message}")
        activity.endUploadPick()
      }
    }
    return true
  }

  /** Removes only the cached files and folders acknowledged or cancelled by Angular. */
  @JavascriptInterface
  fun clearSharedFiles(pathsJson: String) {
    val paths = try {
      val json = JSONArray(pathsJson)
      (0 until json.length()).map { json.getString(it) }
    } catch (e: Exception) {
      Logger.error("Invalid shared file cleanup request: ${e.message}")
      return
    }
    shareExecutor.execute {
      try {
        val root = File(cacheDir, "shared_files").canonicalFile
        for (path in paths) {
          val file = File(path).canonicalFile
          if (file.parentFile == root) file.deleteRecursively()
        }
        synchronized(pendingSharedPaths) {
          pendingSharedPaths.removeAll(paths.toSet())
        }
      } catch (e: Exception) {
        Logger.error("clearSharedFiles failed: ${e.message}")
      }
    }
  }

  /**
   * Sets the status bar and navigation bar icon appearance (light vs dark icons).
   * @param isDark true if the app is currently displaying a dark theme, false for light theme.
   */
  @JavascriptInterface
  fun setSystemTheme(isDark: Boolean) {
    val activity = current?.get() ?: this
    activity.runOnUiThread { activity.applyBarIcons(isDark) }
  }

  private fun applyBarIcons(isDark: Boolean) {
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !isDark
      isAppearanceLightNavigationBars = !isDark
    }
  }

  @JavascriptInterface
  fun isBatteryOptimizationIgnored(): Boolean =
    getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

  @JavascriptInterface
  fun requestIgnoreBatteryOptimizations() {
    try {
      startActivity(settingsIntent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS))
    } catch (e: Exception) {
      Logger.error("requestIgnoreBatteryOptimizations failed: ${e.message}")
    }
  }

  /**
   * Asks for the notification permission. Android shows its dialog only until the user has
   * refused twice; after that, and before Android 13, the app's notification settings open.
   */
  @JavascriptInterface
  fun requestNotifications() {
    if (NotificationManagerCompat.from(this).areNotificationsEnabled()) return
    val activity = current?.get() ?: this
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)
    ) {
      activity.runOnUiThread { activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 100) }
      return
    }
    try {
      startActivity(
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        } else {
          settingsIntent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
        }
      )
    } catch (e: Exception) {
      Logger.error("requestNotifications failed: ${e.message}")
    }
  }

  /** A settings screen for this app. */
  private fun settingsIntent(action: String): Intent =
    Intent(action, Uri.parse("package:$packageName")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

  @JavascriptInterface
  fun isAllFilesAccessGranted(): Boolean = RcloneSafBridge.isAllFilesAccessGranted()

  /** Before Android 11 this is the storage permission. */
  @JavascriptInterface
  fun requestAllFilesAccess() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      val activity = current?.get() ?: this
      activity.runOnUiThread {
        activity.storageRefusedBefore =
          activity.shouldShowRequestPermissionRationale(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        activity.storagePermissionLauncher.launch(
          arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE)
        )
      }
      return
    }
    try {
      startActivity(settingsIntent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION))
    } catch (e: Exception) {
      try {
        // Some devices only offer the list of all apps.
        startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (ex: Exception) {
        Logger.error("Failed to open all files access settings: ${ex.message}")
      }
    }
  }

  /**
   * Opens a local file in its default handler using a FileProvider content:// URI.
   * Avoids FileUriExposedException (Android 7+) that `file://` URIs cause.
   */
  @JavascriptInterface
  fun openLocalFile(absolutePath: String) {
    try {
      val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", File(absolutePath))
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, getMimeType(absolutePath))
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(intent)
    } catch (e: Exception) {
      Logger.error("openLocalFile failed: ${e.message}")
    }
  }

  /**
   * Opens the Android share sheet for a locally cached file.
   * Angular calls this after Rust streams the remote file to app cache.
   */
  @JavascriptInterface
  fun shareFile(absolutePath: String) {
    try {
      val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", File(absolutePath))
      val chooser = Intent.createChooser(
        Intent(Intent.ACTION_SEND).apply {
          type = getMimeType(absolutePath)
          putExtra(Intent.EXTRA_STREAM, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        },
        null
      ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
      startActivity(chooser)
    } catch (e: Exception) {
      Logger.error("shareFile failed: ${e.message}")
    }
  }

  private fun getMimeType(path: String): String {
    val ext = path.substringAfterLast('.', "").lowercase()
    if (ext.isEmpty()) return "*/*"
    return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
  }

  // Access to the phone's files is asked for by the page (requestAllFilesAccess), not at every start.
  private fun requestNotificationPermission() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 100)
    }
  }
}
