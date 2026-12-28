package bakenative.app.medialibrary

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.bakenative.BakeFileAddress
import com.bakenative.generated.MediaLibrarySpec
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

internal interface PendingMedia {
    fun output(): OutputStream
    fun publish(): Boolean
    fun discard()
}

internal fun isVideo(mime: String, name: String): Boolean {
    require(name.isNotBlank() && name != "." && name != ".." && name.none { it == '/' || it == '\\' || it.isISOControl() })
    return when (mime) {
        "image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif" -> false
        "video/mp4", "video/quicktime", "video/3gpp", "video/webm", "video/x-matroska" -> true
        else -> throw IllegalArgumentException("Unsupported media type")
    }
}

// Only publish a complete, closed copy. The source belongs to the caller.
internal suspend fun exportMedia(source: InputStream, insert: () -> PendingMedia): Boolean {
    val context = currentCoroutineContext()
    var pending: PendingMedia? = null
    try {
        source.use { input ->
            context.ensureActive()
            val row = insert()
            pending = row
            row.output().use { output ->
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    context.ensureActive()
                    val count = input.read(buffer)
                    if (count < 0) break
                    output.write(buffer, 0, count)
                    total += count
                }
                if (total == 0L) throw IOException("The media file is empty")
            }
        }
        context.ensureActive()
        if (pending?.publish() != true) throw IOException("Could not publish the media file")
        return true
    } catch (error: Throwable) {
        try {
            pending?.discard()
        } catch (cleanup: Throwable) {
            error.addSuppressed(cleanup)
        }
        throw error
    }
}

class MediaLibraryModule(context: Context) : MediaLibrarySpec() {
    private val resolver = context.contentResolver

    override suspend fun save(uri: String, mimeType: String, name: String): Boolean {
        check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) { "Saving media requires Android 10" }
        val video = isVideo(mimeType, name)
        val collection = if (video) {
            MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        }
        val folder = if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, "$folder/B3Code")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val source = when {
            BakeFileAddress.isAddress(uri) -> {
                val file = File(BakeFileAddress.path(uri))
                require(file.isFile) { "Expected a local media file" }
                file.inputStream()
            }
            uri.startsWith("content://") -> resolver.openInputStream(Uri.parse(uri))
                ?: throw IOException("Could not open the media file")
            else -> throw IllegalArgumentException("Expected a file or content URI")
        }
        return exportMedia(source) {
            val target = resolver.insert(collection, values) ?: throw IOException("Could not create a gallery entry")
            object : PendingMedia {
                override fun output() = resolver.openOutputStream(target) ?: throw IOException("Could not write media")
                override fun publish() = resolver.update(target, ContentValues().apply {
                    put(MediaStore.MediaColumns.IS_PENDING, 0)
                }, null, null) == 1
                override fun discard() {
                    resolver.delete(target, null, null)
                }
            }
        }
    }
}
