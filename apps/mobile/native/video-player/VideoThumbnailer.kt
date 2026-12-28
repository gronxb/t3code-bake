// Display-oriented video thumbnail extraction via Android API 29+ MediaMetadataRetriever.
// Runs off the main thread, never touches AudioManager/audio focus, and saves JPEG copies strictly
// inside the app cache directory without modifying or deleting source files.
package bakenative.app.videoplayer

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import com.bakenative.BakeFileAddress
import com.bakenative.generated.VideoThumbnailResult
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.UUID
import kotlin.math.roundToInt

internal interface VideoFrameRetriever : AutoCloseable {
    fun setDataSource(context: Context, uri: Uri)
    fun extractFrame(timeUs: Long, maxEdge: Int): Bitmap?
}

private class AndroidVideoFrameRetriever : VideoFrameRetriever {
    private val retriever = MediaMetadataRetriever()

    override fun setDataSource(context: Context, uri: Uri) {
        val scheme = uri.scheme?.lowercase()
        if (scheme == "http" || scheme == "https") {
            retriever.setDataSource(uri.toString(), emptyMap())
        } else {
            retriever.setDataSource(context, uri)
        }
    }

    override fun extractFrame(timeUs: Long, maxEdge: Int): Bitmap? {
        // Keep the common poster path cheap. Later timestamps can fall between keyframes.
        val option = if (timeUs == 0L) MediaMetadataRetriever.OPTION_CLOSEST_SYNC
            else MediaMetadataRetriever.OPTION_CLOSEST
        val scaled = runCatching {
            retriever.getScaledFrameAtTime(
                timeUs,
                option,
                maxEdge,
                maxEdge,
            )
        }.getOrNull()
        if (scaled != null) return scaled
        return retriever.getFrameAtTime(timeUs, option)
    }

    override fun close() {
        runCatching { retriever.release() }
    }
}

internal fun fitThumbnailBounds(width: Int, height: Int, maxEdge: Int): Pair<Int, Int> {
    if (width <= 0 || height <= 0 || maxEdge <= 0) return width to height
    val longest = maxOf(width, height)
    if (longest <= maxEdge) return width to height
    val scale = maxEdge.toDouble() / longest.toDouble()
    return (width * scale).roundToInt().coerceIn(1, maxEdge) to
        (height * scale).roundToInt().coerceIn(1, maxEdge)
}

internal class VideoThumbnailer(
    private val context: Context,
    private val cacheRoot: File = context.cacheDir,
    private val makeRetriever: () -> VideoFrameRetriever = { AndroidVideoFrameRetriever() },
) {
    private val appContext = context.applicationContext

    fun extract(rawUri: String, timeSec: Double, maxEdge: Int): VideoThumbnailResult {
        val uri = validateVideoUri(rawUri)
        if (!timeSec.isFinite() || timeSec < 0.0) {
            throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer.thumbnail: timeSec must be non-negative.")
        }
        val clampedEdge = maxEdge.coerceIn(16, 2048)
        val timeUs = (timeSec * 1_000_000.0).toLong().coerceAtLeast(0L)

        var rawBitmap: Bitmap? = null
        var finalBitmap: Bitmap? = null
        try {
            makeRetriever().use { retriever ->
                retriever.setDataSource(appContext, uri)
                rawBitmap = retriever.extractFrame(timeUs, clampedEdge)
            }
            val decoded = rawBitmap
                ?: throw BakeNativeModuleError("E_FAILED", "VideoPlayer.thumbnail: could not decode frame.")
            val (targetW, targetH) = fitThumbnailBounds(decoded.width, decoded.height, clampedEdge)
            finalBitmap = if (targetW < decoded.width || targetH < decoded.height) {
                Bitmap.createScaledBitmap(decoded, targetW, targetH, true)
            } else {
                decoded
            }

            val dir = File(cacheRoot, "video-thumbnails").apply { mkdirs() }
            val outFile = File(dir, "${thumbnailKey(uri.toString(), timeUs, clampedEdge)}.jpg")
            writeJpegAtomically(finalBitmap, outFile)
            return VideoThumbnailResult(
                uri = BakeFileAddress.address(outFile.toURI().path),
                width = finalBitmap.width.toLong(),
                height = finalBitmap.height.toLong(),
            )
        } catch (e: BakeNativeModuleError) {
            throw e
        } catch (e: Exception) {
            throw BakeNativeModuleError("E_FAILED", "VideoPlayer.thumbnail: ${e.message ?: "failed"}")
        } finally {
            if (finalBitmap != null && finalBitmap !== rawBitmap && !finalBitmap.isRecycled) {
                finalBitmap.recycle()
            }
            if (rawBitmap != null && !rawBitmap.isRecycled) {
                rawBitmap.recycle()
            }
        }
    }

    private fun writeJpegAtomically(bitmap: Bitmap, dest: File) {
        val temp = File(dest.parentFile, "${dest.name}.tmp-${UUID.randomUUID()}")
        try {
            val encoded = temp.outputStream().use { out ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, 82, out)
            }
            if (!encoded) {
                throw BakeNativeModuleError("E_FAILED", "VideoPlayer.thumbnail: JPEG encoding failed.")
            }
            try {
                Files.move(
                    temp.toPath(),
                    dest.toPath(),
                    StandardCopyOption.REPLACE_EXISTING,
                    StandardCopyOption.ATOMIC_MOVE,
                )
            } catch (_: Exception) {
                Files.move(temp.toPath(), dest.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        } finally {
            if (temp.exists()) temp.delete()
        }
    }

    private fun thumbnailKey(uri: String, timeUs: Long, maxEdge: Int): String {
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update("$uri|$timeUs|$maxEdge".toByteArray(Charsets.UTF_8))
        return digest.digest().take(16).joinToString("") { "%02x".format(it) }
    }
}
