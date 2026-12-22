package com.rclone.manager

import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.graphics.Point
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.HandlerThread
import android.os.OperationCanceledException
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.SystemClock
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import android.util.LruCache
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import android.system.ErrnoException
import android.system.OsConstants
import java.io.FileNotFoundException
import java.time.OffsetDateTime
import java.time.format.DateTimeParseException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * The VFS open mode for a parsed [ParcelFileDescriptor] mode. "w" truncates like "wt";
 * writing shorter content into an untruncated file would keep its old tail.
 */
internal fun vfsOpenMode(pfdMode: Int): String = when {
  (pfdMode and ParcelFileDescriptor.MODE_WRITE_ONLY) == 0 -> "r"
  (pfdMode and ParcelFileDescriptor.MODE_TRUNCATE) != 0 -> "rwt"
  else -> "rw"
}

/** "name (n).ext", keeping a file's extension; folder names are numbered as a whole. */
internal fun numberedName(displayName: String, isDir: Boolean, n: Int): String {
  val dot = if (isDir) -1 else displayName.lastIndexOf('.')
  if (dot <= 0) return "$displayName ($n)"
  return "${displayName.substring(0, dot)} ($n)${displayName.substring(dot)}"
}

/** Splits "remote:/path" into the remote's name and the path without outer slashes. */
internal fun parseDocumentId(documentId: String): Pair<String, String> =
  documentId.substringBefore(":/") to documentId.substringAfter(":/", "").trim('/')

internal fun documentIdOf(remote: String, path: String): String = "$remote:/$path"

internal fun childPath(parent: String, name: String): String = if (parent.isEmpty()) name else "$parent/$name"

internal fun parentPath(path: String): String = path.substringBeforeLast('/', "")

class RcloneDocumentsProvider : DocumentsProvider() {

  companion object {
    private val DEFAULT_ROOT_PROJECTION: Array<String> = arrayOf(
      Root.COLUMN_ROOT_ID,
      Root.COLUMN_FLAGS,
      Root.COLUMN_ICON,
      Root.COLUMN_TITLE,
      Root.COLUMN_SUMMARY,
      Root.COLUMN_DOCUMENT_ID,
      Root.COLUMN_MIME_TYPES
    )

    private val DEFAULT_DOCUMENT_PROJECTION: Array<String> = arrayOf(
      Document.COLUMN_DOCUMENT_ID,
      Document.COLUMN_MIME_TYPE,
      Document.COLUMN_DISPLAY_NAME,
      Document.COLUMN_LAST_MODIFIED,
      Document.COLUMN_FLAGS,
      Document.COLUMN_SIZE
    )

    private const val CHANGE_FLAGS =
      Document.FLAG_SUPPORTS_DELETE or
        Document.FLAG_SUPPORTS_REMOVE or
        Document.FLAG_SUPPORTS_RENAME or
        Document.FLAG_SUPPORTS_COPY or
        Document.FLAG_SUPPORTS_MOVE

    // A read blocks its thread on the network, so one thread for every open file would let a
    // single slow stream stall all the others.
    private const val PROXY_IO_THREADS = 8
    private val proxyHandlers: List<Handler> by lazy {
      List(PROXY_IO_THREADS) { index ->
        Handler(HandlerThread("RcloneProxyIoThread-$index").apply { start() }.looper)
      }
    }
    private val nextProxyHandler = AtomicInteger(0)

    private fun pickProxyHandler(): Handler =
      proxyHandlers[Math.floorMod(nextProxyHandler.getAndIncrement(), PROXY_IO_THREADS)]
    private const val LISTING_FRESH_MS = 10_000L
    private const val LISTING_WAIT_MS = 2_000L
    private const val MAX_NAME_ATTEMPTS = 32

    /** [items] is null when the listing failed; the failure is kept as long as a success. */
    private class Listing(val items: JSONArray?, val loadedAt: Long)

    private val listings = LruCache<String, Listing>(32)
    private val loading = ConcurrentHashMap<String, Future<JSONArray?>>()
    private val listExecutor: ExecutorService by lazy {
      Executors.newFixedThreadPool(4) { r ->
        Thread(r, "RcloneListWorker").apply { isDaemon = true }
      }
    }
    private val asyncCloseExecutor: ExecutorService by lazy {
      Executors.newFixedThreadPool(2) { r ->
        Thread(r, "RcloneAsyncCloseWorker").apply { isDaemon = true }
      }
    }
  }

  /** Adds the row of an entry as rclone lists it, below [path] of [remote]. */
  private fun MatrixCursor.addDocument(remote: String, path: String, item: JSONObject) {
    val name = item.getString("Name")
    val isDir = item.optBoolean("IsDir")
    val mimeType = if (isDir) Document.MIME_TYPE_DIR else item.optString("MimeType").ifEmpty { mimeTypeOf(name) }
    var flags = CHANGE_FLAGS or if (isDir) Document.FLAG_DIR_SUPPORTS_CREATE else Document.FLAG_SUPPORTS_WRITE
    if (isThumbnailSupported(mimeType)) flags = flags or Document.FLAG_SUPPORTS_THUMBNAIL

    newRow()
      .add(Document.COLUMN_DOCUMENT_ID, documentIdOf(remote, path))
      .add(Document.COLUMN_MIME_TYPE, mimeType)
      .add(Document.COLUMN_DISPLAY_NAME, name)
      .add(Document.COLUMN_LAST_MODIFIED, parseModTime(item.optString("ModTime")))
      .add(Document.COLUMN_FLAGS, flags)
      // Google Docs and some folders have no known size.
      .add(Document.COLUMN_SIZE, item.optLong("Size", -1L).takeIf { it >= 0 && !isDir })
  }

  private fun MatrixCursor.addDocuments(remote: String, items: JSONArray?) {
    for (i in 0 until (items?.length() ?: 0)) {
      val item = items!!.getJSONObject(i)
      addDocument(remote, item.getString("Path"), item)
    }
  }

  private inline fun <R> withParcelableException(block: () -> R): R {
    try {
      return block()
    } catch (e: Throwable) {
      when (e) {
        is SecurityException,
        is IllegalArgumentException,
        is NullPointerException,
        is IllegalStateException,
        is UnsupportedOperationException,
        is OperationCanceledException,
        is FileNotFoundException -> throw e
        else -> throw IllegalStateException(e.message ?: "Operation failed", e)
      }
    }
  }

  /** Null, "unknown" to the file manager, without a time or on Android 7, which cannot parse it. */
  private fun parseModTime(modTime: String): Long? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    return try {
      OffsetDateTime.parse(modTime).toInstant().toEpochMilli()
    } catch (_: DateTimeParseException) {
      null
    }
  }

  private val authority: String get() = "${context!!.packageName}.documents"

  // Providers are created on the main thread whenever the process starts, including for the
  // boot receiver and the keep-alive service, so the native libraries load on first use instead.
  override fun onCreate(): Boolean = true

  private fun ensureInit() {
    RcloneSafBridge.ensureInitialized(context!!)
  }

  override fun queryRoots(projection: Array<out String>?): Cursor = withParcelableException {
    ensureInit()
    val result = MatrixCursor(projection ?: DEFAULT_ROOT_PROJECTION)
    result.setNotificationUri(context!!.contentResolver, DocumentsContract.buildRootsUri(authority))

    for (root in RcloneSafBridge.getSafRoots()) {
      val row = result.newRow()
      row.add(Root.COLUMN_ROOT_ID, root.remoteName)
      row.add(
        Root.COLUMN_FLAGS,
        Root.FLAG_SUPPORTS_CREATE or
          Root.FLAG_SUPPORTS_SEARCH or
          Root.FLAG_SUPPORTS_IS_CHILD
      )
      row.add(Root.COLUMN_ICON, R.mipmap.ic_launcher)
      row.add(Root.COLUMN_TITLE, root.remoteName)
      row.add(Root.COLUMN_SUMMARY, root.source)
      row.add(Root.COLUMN_DOCUMENT_ID, documentIdOf(root.remoteName, ""))
      row.add(Root.COLUMN_MIME_TYPES, "*/*")
    }

    return result
  }

  override fun queryDocument(documentId: String, projection: Array<out String>?): Cursor = withParcelableException {
    ensureInit()
    val result = MatrixCursor(projection ?: DEFAULT_DOCUMENT_PROJECTION)
    result.setNotificationUri(context!!.contentResolver, DocumentsContract.buildDocumentUri(authority, documentId))
    val (remote, path) = parseDocumentId(documentId)

    if (path.isEmpty()) {
      result.newRow()
        .add(Document.COLUMN_DOCUMENT_ID, documentId)
        .add(Document.COLUMN_MIME_TYPE, Document.MIME_TYPE_DIR)
        .add(Document.COLUMN_DISPLAY_NAME, remote)
        .add(Document.COLUMN_FLAGS, Document.FLAG_DIR_SUPPORTS_CREATE)
    } else {
      result.addDocument(remote, path, requireInfo(documentId))
    }
    return result
  }

  /** What the remote says about a document; one it does not have is an error, not an empty file. */
  private fun requireInfo(documentId: String): JSONObject {
    val (remote, path) = parseDocumentId(documentId)
    return RcloneSafBridge.getFileInfo(remote, path) ?: throw FileNotFoundException("$documentId not found")
  }

  override fun queryChildDocuments(
    parentDocumentId: String,
    projection: Array<out String>?,
    sortOrder: String?
  ): Cursor = withParcelableException {
    ensureInit()
    val (remote, path) = parseDocumentId(parentDocumentId)
    val notifyUri = DocumentsContract.buildChildDocumentsUri(authority, parentDocumentId)
    val loaded = loadCached(documentIdOf(remote, path), notifyUri) { RcloneSafBridge.listDirectory(remote, path) }
    val result = loaded.toCursor(projection, notifyUri)
    result.addDocuments(remote, loaded.items)
    return result
  }

  /** [items] is null when loading failed; [isLoading] while it still runs in the background. */
  private class Loaded(val items: JSONArray?, val isLoading: Boolean)

  /**
   * A listing or search waits on the network, and this runs on one of the few binder threads, so
   * it waits briefly and otherwise answers "loading" and notifies [notifyUri] once it is done.
   */
  private fun loadCached(key: String, notifyUri: Uri, load: () -> JSONArray?): Loaded {
    val cached = listings.get(key)
    if (cached != null && SystemClock.elapsedRealtime() - cached.loadedAt < LISTING_FRESH_MS) {
      return Loaded(cached.items, isLoading = false)
    }
    return try {
      Loaded(startLoad(key, notifyUri, load).get(LISTING_WAIT_MS, TimeUnit.MILLISECONDS), isLoading = false)
    } catch (_: TimeoutException) {
      Loaded(cached?.items ?: JSONArray(), isLoading = true)
    } catch (_: ExecutionException) {
      Loaded(null, isLoading = false)
    }
  }

  /**
   * One load per key at a time; callers share it, and it notifies when it is done. Failures are
   * cached too: the notification makes the file manager query again, and an uncached failure
   * would start the next load, so an unreachable remote would be retried for as long as the
   * folder stays open.
   */
  private fun startLoad(key: String, notifyUri: Uri, load: () -> JSONArray?): Future<JSONArray?> =
    loading.computeIfAbsent(key) {
      listExecutor.submit<JSONArray?> {
        try {
          val items = load()
          listings.put(key, Listing(items, SystemClock.elapsedRealtime()))
          items
        } finally {
          loading.remove(key)
          context!!.contentResolver.notifyChange(notifyUri, null)
        }
      }
    }

  private fun Loaded.toCursor(projection: Array<out String>?, notifyUri: Uri): MatrixCursor {
    val result = MatrixCursor(projection ?: DEFAULT_DOCUMENT_PROJECTION, (items?.length() ?: 0).coerceAtLeast(1))
    if (isLoading) {
      result.setExtras(Bundle().apply { putBoolean(DocumentsContract.EXTRA_LOADING, true) })
    } else if (items == null) {
      result.setExtras(Bundle().apply {
        putString(DocumentsContract.EXTRA_ERROR, context!!.getString(R.string.saf_folder_load_failed))
      })
    }
    result.setNotificationUri(context!!.contentResolver, notifyUri)
    return result
  }

  override fun isChildDocument(parentDocumentId: String, documentId: String): Boolean = withParcelableException {
    val (parentRemote, parent) = parseDocumentId(parentDocumentId)
    val (remote, path) = parseDocumentId(documentId)
    return parentRemote == remote && (parent.isEmpty() || path.startsWith("$parent/"))
  }

  override fun copyDocument(sourceDocumentId: String, targetParentDocumentId: String): String =
    withParcelableException {
      transferDocument(move = false, sourceDocumentId, targetParentDocumentId)
    }

  override fun moveDocument(
    sourceDocumentId: String,
    sourceParentDocumentId: String,
    targetParentDocumentId: String
  ): String = withParcelableException {
    transferDocument(move = true, sourceDocumentId, targetParentDocumentId)
  }

  private fun transferDocument(move: Boolean, sourceDocumentId: String, targetParentDocumentId: String): String {
    ensureInit()
    val (srcRemote, srcPath) = parseDocumentId(sourceDocumentId)
    val (dstRemote, dstParent) = parseDocumentId(targetParentDocumentId)
    val isDir = requireInfo(sourceDocumentId).optBoolean("IsDir")
    val dstPath = uniqueChildPath(dstRemote, dstParent, srcPath.substringAfterLast('/'), isDir)

    if (!RcloneSafBridge.transferItem(move, srcRemote, srcPath, dstRemote, dstPath, isDir)) {
      throw FileNotFoundException("Failed to transfer $sourceDocumentId to $targetParentDocumentId")
    }
    if (move) notifyChildrenChanged(srcRemote, parentPath(srcPath))
    notifyChildrenChanged(dstRemote, dstParent)
    return documentIdOf(dstRemote, dstPath)
  }

  override fun findDocumentPath(
    parentDocumentId: String?,
    childDocumentId: String
  ): DocumentsContract.Path? = withParcelableException {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    val (remote, path) = parseDocumentId(childDocumentId)
    val pathSegments = mutableListOf(documentIdOf(remote, ""))
    path.split('/').filter { it.isNotEmpty() }.runningReduce(::childPath)
      .mapTo(pathSegments) { documentIdOf(remote, it) }

    if (parentDocumentId == null) return DocumentsContract.Path(remote, pathSegments)
    // Relative to a parent, the path starts there and names no root.
    val start = pathSegments.indexOf(parentDocumentId)
    if (start < 0) throw FileNotFoundException("$childDocumentId is not inside $parentDocumentId")
    return DocumentsContract.Path(null, pathSegments.subList(start, pathSegments.size))
  }

  override fun querySearchDocuments(
    rootId: String,
    query: String,
    projection: Array<out String>?
  ): Cursor = withParcelableException {
    ensureInit()
    val notifyUri = DocumentsContract.buildSearchDocumentsUri(authority, rootId, query)
    // A recursive search takes longer than a listing, so it is loaded like one. The key cannot
    // collide with a listing's "remote:/path".
    val loaded = loadCached("\u0000search\u0000$rootId\u0000$query", notifyUri) {
      RcloneSafBridge.searchFiles(rootId, query)
    }
    val result = loaded.toCursor(projection, notifyUri)
    result.addDocuments(rootId, loaded.items)
    return result
  }

  override fun createDocument(
    parentDocumentId: String,
    mimeType: String,
    displayName: String
  ): String = withParcelableException {
    ensureInit()
    val (remote, parent) = parseDocumentId(parentDocumentId)
    val isDir = mimeType == Document.MIME_TYPE_DIR
    val path = uniqueChildPath(remote, parent, displayName, isDir)

    if (isDir) {
      if (!RcloneSafBridge.createDirectory(remote, path)) throw FileNotFoundException("Failed to create dir $path")
    } else {
      val handle = RcloneSafBridge.openVfsFile(remote, path, "w")
        ?: throw FileNotFoundException("Failed to create file $path")
      RcloneSafBridge.closeVfsFile(handle.getLong("handle_id"))
    }
    // The VFS made the file itself and uploads it later; the remote does not have it yet.
    notifyChildrenChanged(remote, parent, changedRemote = isDir)
    return documentIdOf(remote, path)
  }

  /**
   * Picks "name (1).ext" and so on when the name is taken, as the provider contract asks;
   * creating, copying, moving or renaming over an existing file would lose its contents.
   */
  private fun uniqueChildPath(remote: String, parent: String, displayName: String, isDir: Boolean): String =
    (0..MAX_NAME_ATTEMPTS).asSequence()
      .map { n -> childPath(parent, if (n == 0) displayName else numberedName(displayName, isDir, n)) }
      .firstOrNull { RcloneSafBridge.getFileInfo(remote, it) == null }
      ?: throw FileNotFoundException("No free name for $displayName")

  override fun deleteDocument(documentId: String): Unit = withParcelableException {
    ensureInit()
    val (remote, path) = parseDocumentId(documentId)
    // A document that is already gone counts as deleted.
    val info = RcloneSafBridge.getFileInfo(remote, path)
    if (info != null && !RcloneSafBridge.deleteItem(remote, path, info.optBoolean("IsDir"))) {
      throw FileNotFoundException("Failed to delete $documentId")
    }
    notifyChildrenChanged(remote, parentPath(path))
  }

  override fun removeDocument(documentId: String, parentDocumentId: String) {
    deleteDocument(documentId)
    // The system does this after a delete, but not after a remove.
    revokeDocumentPermission(documentId)
  }

  override fun renameDocument(documentId: String, displayName: String): String = withParcelableException {
    ensureInit()
    val (remote, path) = parseDocumentId(documentId)
    val parent = parentPath(path)
    if (childPath(parent, displayName) == path) return documentId
    val isDir = requireInfo(documentId).optBoolean("IsDir")
    val newPath = uniqueChildPath(remote, parent, displayName, isDir)

    if (!RcloneSafBridge.transferItem(move = true, remote, path, remote, newPath, isDir)) {
      throw FileNotFoundException("Failed to rename $documentId")
    }
    notifyChildrenChanged(remote, parent)
    return documentIdOf(remote, newPath)
  }

  override fun openDocument(
    documentId: String,
    mode: String,
    signal: CancellationSignal?
  ): ParcelFileDescriptor = withParcelableException {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      throw FileNotFoundException("Opening remote files needs Android 8")
    }
    signal?.throwIfCanceled()
    ensureInit()
    val (remote, path) = parseDocumentId(documentId)
    val pfdMode = ParcelFileDescriptor.parseMode(mode)
    val handle = RcloneSafBridge.openVfsFile(remote, path, vfsOpenMode(pfdMode))
      ?: throw FileNotFoundException("Could not open document $documentId")
    val handleId = handle.getLong("handle_id")
    val fileSize = handle.getLong("size")

    val isClosed = AtomicBoolean(false)
    val closeHandleOnce = {
      if (isClosed.compareAndSet(false, true)) {
        asyncCloseExecutor.execute { RcloneSafBridge.closeVfsFile(handleId) }
      }
    }

    val callback = object : ProxyFileDescriptorCallback() {
      override fun onGetSize(): Long = fileSize

      override fun onRead(offset: Long, size: Int, data: ByteArray): Int {
        val n = RcloneSafBridge.readVfsFile(handleId, offset, size, data)
        if (n < 0) throw ErrnoException("onRead", OsConstants.EIO)
        return n
      }

      override fun onWrite(offset: Long, size: Int, data: ByteArray): Int {
        val n = RcloneSafBridge.writeVfsFile(handleId, offset, data, size)
        if (n < 0) throw ErrnoException("onWrite", OsConstants.EIO)
        return n
      }

      // The file uploads once it is closed. Without this override, fsync fails.
      override fun onFsync() = Unit

      override fun onRelease() = closeHandleOnce()
    }

    signal?.setOnCancelListener { closeHandleOnce() }

    try {
      return context!!.getSystemService(StorageManager::class.java)
        .openProxyFileDescriptor(pfdMode, callback, pickProxyHandler())
    } catch (e: Exception) {
      closeHandleOnce()
      throw FileNotFoundException("Failed to open proxy file descriptor for $documentId: ${e.message}")
    }
  }

  override fun openDocumentThumbnail(
    documentId: String,
    sizeHint: Point?,
    signal: CancellationSignal?
  ): AssetFileDescriptor? = withParcelableException {
    if (!isThumbnailSupported(mimeTypeOf(documentId))) return null
    return AssetFileDescriptor(openDocument(documentId, "r", signal), 0, AssetFileDescriptor.UNKNOWN_LENGTH)
  }

  // The thumbnail is the file itself, which the file manager can only decode for images; for
  // video, audio and PDF it would open a remote stream per item for nothing.
  private fun isThumbnailSupported(mimeType: String): Boolean = mimeType.startsWith("image/")

  /**
   * Makes file managers list the folder again. [changedRemote] is false for a change made
   * through the VFS, which knows it already.
   */
  private fun notifyChildrenChanged(remote: String, path: String, changedRemote: Boolean = true) {
    if (changedRemote) RcloneSafBridge.forgetDirectory(remote, path)
    val documentId = documentIdOf(remote, path)
    listings.remove(documentId)
    context!!.contentResolver.notifyChange(DocumentsContract.buildChildDocumentsUri(authority, documentId), null)
  }

  private fun mimeTypeOf(name: String): String =
    MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
      ?: "application/octet-stream"
}
