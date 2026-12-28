// Android OS and filesystem adapters for incoming shares: ContentResolver metadata/readability
// probing, atomic queue persistence, and Activity intent clearing on the main looper.
package bakenative.app.incomingshare

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.lang.ref.WeakReference
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID

internal interface ShareContentResolver {
    fun isOwnPrivateProvider(authority: String): Boolean
    fun takePersistableReadPermission(uri: Uri): Boolean
    fun releasePersistableReadPermission(uri: Uri)
    fun resolveStream(item: PendingShareItem, ownPackageName: String): ResolvedShareItem?
}

internal interface ShareQueuePersistence {
    fun load(): PersistedQueueState
    fun save(state: PersistedQueueState)
}

internal interface ActivityIntentHost {
    val activityKey: Any
    fun clearIntentIfMatching(
        expectedIntent: Intent?,
        isStillCurrent: () -> Boolean = { true },
    )
}

internal class AndroidActivityIntentHost(
    activity: Activity,
    private val runOnMain: ((() -> Unit) -> Unit)? = null,
) : ActivityIntentHost {
    private val ref = WeakReference(activity)
    override val activityKey: Any get() = ref.get() ?: this

    override fun clearIntentIfMatching(
        expectedIntent: Intent?,
        isStillCurrent: () -> Boolean,
    ) {
        val clearTask = {
            val activity = ref.get()
            if (activity != null && !activity.isDestroyed && isStillCurrent()) {
                if (expectedIntent != null && activity.intent === expectedIntent) {
                    activity.setIntent(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER))
                }
            }
        }
        val custom = runOnMain
        if (custom != null) {
            custom(clearTask)
            return
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            clearTask()
        } else {
            Handler(Looper.getMainLooper()).post(clearTask)
        }
    }
}

internal class FileShareQueuePersistence(private val file: File) : ShareQueuePersistence {
    override fun load(): PersistedQueueState {
        if (!file.exists()) return PersistedQueueState()
        val raw = file.readText(Charsets.UTF_8)
        return deserializeQueueState(raw)
    }

    override fun save(state: PersistedQueueState) {
        val parent = requireNotNull(file.parentFile)
        if (!parent.isDirectory) parent.mkdirs()
        val temp = File(parent, "${file.name}.tmp-${UUID.randomUUID()}")
        try {
            temp.writeText(serializeQueueState(state), Charsets.UTF_8)
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            if (temp.exists()) temp.delete()
        }
    }
}

internal class AndroidShareContentResolver(private val context: Context) : ShareContentResolver {
    private val appContext = context.applicationContext

    override fun isOwnPrivateProvider(authority: String): Boolean {
        val info = runCatching {
            appContext.packageManager.resolveContentProvider(authority, 0)
        }.getOrNull() ?: return false
        return info.packageName == appContext.packageName && !info.exported
    }

    override fun takePersistableReadPermission(uri: Uri): Boolean = runCatching {
        appContext.contentResolver.takePersistableUriPermission(
            uri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
        true
    }.getOrDefault(false)

    override fun releasePersistableReadPermission(uri: Uri) {
        runCatching {
            appContext.contentResolver.releasePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION,
            )
        }
    }

    override fun resolveStream(item: PendingShareItem, ownPackageName: String): ResolvedShareItem? {
        val uri = runCatching { Uri.parse(item.value) }.getOrNull() ?: return null
        if (!isAllowedContentUri(uri, ownPackageName, ::isOwnPrivateProvider)) return null

        val afdResult = verifyReadableAndMeasure(uri)
        if (!afdResult.readable) return null

        var displayName: String? = null
        var size: Long? = null
        runCatching {
            appContext.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null,
                null,
                null,
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                        displayName = sanitizeFileName(cursor.getString(nameIdx))
                    }
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        val rawSize = cursor.getLong(sizeIdx)
                        if (rawSize in 0L..MAX_SAFE_JS_INTEGER) size = rawSize
                    }
                }
            }
        }

        if (displayName == null) {
            displayName = sanitizeFileName(uri.lastPathSegment)
        }
        if (size == null) {
            size = afdResult.length?.takeIf { it in 0L..MAX_SAFE_JS_INTEGER }
        }

        val providerMime = runCatching { appContext.contentResolver.getType(uri) }
            .getOrNull()
            ?.let(::normalizeConcreteMime)
        val nameMime = displayName?.let(::mimeFromFileName)
        val intentMime = item.intentMimeType?.let(::normalizeConcreteMime)
        val mimeType = providerMime ?: nameMime ?: intentMime
        val shareType = classifyStreamShareType(mimeType, item.intentMimeType)

        return ResolvedShareItem(
            shareType = shareType,
            value = item.value,
            mimeType = mimeType,
            originalName = displayName,
            contentSize = size,
        )
    }

    private data class ReadProbe(val readable: Boolean, val length: Long?)

    private fun verifyReadableAndMeasure(uri: Uri): ReadProbe {
        try {
            val afd = appContext.contentResolver.openAssetFileDescriptor(uri, "r")
            if (afd != null) {
                return afd.use { descriptor ->
                    val len = descriptor.length.takeIf { it >= 0L }
                    ReadProbe(readable = true, length = len)
                }
            }
        } catch (_: SecurityException) {
            return ReadProbe(readable = false, length = null)
        } catch (_: FileNotFoundException) {
            return ReadProbe(readable = false, length = null)
        } catch (_: IOException) {
            return ReadProbe(readable = false, length = null)
        } catch (_: RuntimeException) {
            return ReadProbe(readable = false, length = null)
        }

        // Fallback when a ContentProvider or test shadow exposes openInputStream without an AFD.
        return try {
            val stream = appContext.contentResolver.openInputStream(uri)
                ?: return ReadProbe(readable = false, length = null)
            stream.use { ReadProbe(readable = true, length = null) }
        } catch (_: Exception) {
            ReadProbe(readable = false, length = null)
        }
    }
}
