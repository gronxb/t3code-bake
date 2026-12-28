// PhotoEditor on Android: ImageDecoder software decode (API 28+), ordered Canvas transforms,
// immutable independent handles, and exclusive cache-dir JPEG/PNG output. Spec: PhotoEditor.native.ts.
package bakenative.app.photoeditor

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.Rect
import com.bakenative.generated.PhotoEdit
import com.bakenative.generated.PhotoEditKind
import com.bakenative.generated.PhotoEditorSpec
import com.bakenative.generated.PhotoOutput
import com.bakenative.generated.PhotoPixels
import com.bakenative.generated.PhotoSource
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.StandardOpenOption
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal interface PhotoDecoder {
    /** Decodes [file] in EXIF-normalized display orientation into a software [Bitmap]. */
    fun decode(file: File, maxWidth: Long?, maxHeight: Long?): Bitmap
}

internal interface PhotoEncoder {
    /** Encodes [bitmap] into [output] using [format] and [jpegQuality] (0..100). */
    fun encode(bitmap: Bitmap, format: PhotoFormat, jpegQuality: Int, output: OutputStream): Boolean
}

private class ImageDecoderPhotoDecoder : PhotoDecoder {
    override fun decode(file: File, maxWidth: Long?, maxHeight: Long?): Bitmap {
        val source = ImageDecoder.createSource(file)
        return ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.isMutableRequired = false
            val srcWidth = info.size.width
            val srcHeight = info.size.height
            if (srcWidth > 0 && srcHeight > 0) {
                val fitted = fitWithinBounds(srcWidth, srcHeight, maxWidth, maxHeight)
                if (fitted.width < srcWidth || fitted.height < srcHeight) {
                    decoder.setTargetSize(fitted.width, fitted.height)
                }
            }
        }
    }
}

private class BitmapPhotoEncoder : PhotoEncoder {
    override fun encode(
        bitmap: Bitmap,
        format: PhotoFormat,
        jpegQuality: Int,
        output: OutputStream,
    ): Boolean {
        val compressFormat = when (format) {
            PhotoFormat.JPEG -> Bitmap.CompressFormat.JPEG
            PhotoFormat.PNG -> Bitmap.CompressFormat.PNG
        }
        val quality = if (format == PhotoFormat.PNG) 100 else jpegQuality
        return bitmap.compress(compressFormat, quality, output)
    }
}

class PhotoEditorModule internal constructor(
    context: Context?,
    decoder: PhotoDecoder? = null,
    encoder: PhotoEncoder? = null,
    cacheRoot: File? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : PhotoEditorSpec() {
    constructor(context: Context) : this(context.applicationContext, null, null, null, Dispatchers.IO)

    private val cacheDirectory: File = cacheRoot
        ?: context?.cacheDir
        ?: throw IllegalArgumentException("PhotoEditorModule needs a context or cacheRoot")

    private val photoDecoder: PhotoDecoder = decoder ?: ImageDecoderPhotoDecoder()
    private val photoEncoder: PhotoEncoder = encoder ?: BitmapPhotoEncoder()

    /**
     * Ref-counted bitmap handle so concurrent `render` / `save` calls never race with `release`
     * or `releaseResources` recycling the underlying native pixel memory.
     */
    private class RetainedBitmap(val bitmap: Bitmap) {
        private var refs = 1

        fun tryAcquireLocked(): Boolean {
            if (refs <= 0 || bitmap.isRecycled) return false
            refs += 1
            return true
        }

        fun releaseLocked(): Bitmap? {
            if (refs <= 0) return null
            refs -= 1
            return if (refs == 0 && !bitmap.isRecycled) bitmap else null
        }
    }

    private val lock = Any()
    private val retained = HashMap<String, RetainedBitmap>()
    private var nextHandleId = 1L
    private var releaseGeneration = 0L

    private fun borrowRetained(handle: String): RetainedBitmap {
        val entry = synchronized(lock) {
            val existing = retained[handle] ?: return@synchronized null
            if (existing.tryAcquireLocked()) existing else null
        }
        return entry ?: throw BakeNativeModuleError("E_NOT_FOUND", "Unknown photo handle.")
    }

    private fun releaseRef(entry: RetainedBitmap) {
        val toRecycle = synchronized(lock) { entry.releaseLocked() }
        toRecycle?.recycle()
    }

    override suspend fun render(source: PhotoSource, edits: List<PhotoEdit>): PhotoPixels =
        withContext(ioDispatcher) {
            val uri = source.uri
            val sourceHandle = source.handle
            if ((uri == null) == (sourceHandle == null)) {
                throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: expected exactly one of uri or handle.")
            }

            try {
                validatePositiveBound(source.maxWidth, "maxWidth")
                validatePositiveBound(source.maxHeight, "maxHeight")
            } catch (e: IllegalArgumentException) {
                throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: ${e.message}")
            }

            val startGeneration = synchronized(lock) { releaseGeneration }

            if (uri != null) {
                val file = try {
                    resolveLocalFileUri(uri)
                } catch (e: IllegalArgumentException) {
                    throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: ${e.message}")
                }
                if (!file.exists()) {
                    throw BakeNativeModuleError("E_NOT_FOUND", "PhotoEditor.render: file does not exist.")
                }
                if (!file.isFile) {
                    throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: URI does not name a file.")
                }

                // A leading resize edit can also bound decoding when no source bounds were provided.
                val leadingResize =
                    if (source.maxWidth == null && source.maxHeight == null &&
                        edits.firstOrNull()?.kind == PhotoEditKind.RESIZE
                    ) {
                        edits.first()
                    } else {
                        null
                    }
                val decodeMaxW: Long?
                val decodeMaxH: Long?
                if (leadingResize != null) {
                    if (leadingResize.width == null && leadingResize.height == null) {
                        throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: resize requires width or height.")
                    }
                    try {
                        validatePositiveBound(leadingResize.width, "width")
                        validatePositiveBound(leadingResize.height, "height")
                    } catch (e: IllegalArgumentException) {
                        throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: ${e.message}")
                    }
                    decodeMaxW = leadingResize.width
                    decodeMaxH = leadingResize.height
                } else {
                    decodeMaxW = source.maxWidth
                    decodeMaxH = source.maxHeight
                }

                val decoded = try {
                    photoDecoder.decode(file, decodeMaxW, decodeMaxH)
                } catch (e: BakeNativeModuleError) {
                    throw e
                } catch (e: IllegalArgumentException) {
                    throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: ${e.message}")
                } catch (e: Throwable) {
                    throw BakeNativeModuleError("E_FAILED", "PhotoEditor.render: failed to decode photo (${e.message ?: e}).")
                }

                return@withContext finishRender(
                    initial = decoded,
                    initiallyOwned = true,
                    maxWidth = source.maxWidth,
                    maxHeight = source.maxHeight,
                    edits = edits,
                    startGeneration = startGeneration,
                )
            }

            val borrowed = borrowRetained(sourceHandle!!)
            try {
                finishRender(
                    initial = borrowed.bitmap,
                    initiallyOwned = false,
                    maxWidth = source.maxWidth,
                    maxHeight = source.maxHeight,
                    edits = edits,
                    startGeneration = startGeneration,
                )
            } finally {
                releaseRef(borrowed)
            }
        }

    private fun finishRender(
        initial: Bitmap,
        initiallyOwned: Boolean,
        maxWidth: Long?,
        maxHeight: Long?,
        edits: List<PhotoEdit>,
        startGeneration: Long,
    ): PhotoPixels {
        var current = initial
        var owned = initiallyOwned
        try {
            if (current.isRecycled || current.width <= 0 || current.height <= 0) {
                throw BakeNativeModuleError("E_FAILED", "PhotoEditor.render: decoded bitmap is empty.")
            }

            // Ensure software backing bitmap before Canvas operations.
            if (current.config == Bitmap.Config.HARDWARE) {
                val software = current.copy(Bitmap.Config.ARGB_8888, false)
                    ?: throw BakeNativeModuleError("E_FAILED", "PhotoEditor.render: unable to copy software bitmap.")
                if (owned) current.recycle()
                current = software
                owned = true
            }

            // Enforce source aspect-fit bounds (never upscaling).
            val fitted = fitWithinBounds(current.width, current.height, maxWidth, maxHeight)
            if (fitted.width != current.width || fitted.height != current.height) {
                val scaled = scaleBitmap(current, fitted.width, fitted.height)
                if (owned) current.recycle()
                current = scaled
                owned = true
            }

            for (edit in edits) {
                val next = applyEdit(current, edit)
                if (next !== current) {
                    if (owned) current.recycle()
                    current = next
                    owned = true
                }
            }

            // Handles are always independent and immutable; detach from any borrowed handle bitmap.
            if (!owned) {
                current = copyIndependentBitmap(current)
                owned = true
            }

            val handle = synchronized(lock) {
                if (releaseGeneration != startGeneration) {
                    null
                } else {
                    val id = "photo-${nextHandleId++}"
                    retained[id] = RetainedBitmap(current)
                    id
                }
            }
            if (handle == null) {
                if (!current.isRecycled) current.recycle()
                throw BakeNativeModuleError("E_FAILED", "PhotoEditor.render: module resources were released.")
            }
            return PhotoPixels(
                handle = handle,
                width = current.width.toLong(),
                height = current.height.toLong(),
            )
        } catch (e: BakeNativeModuleError) {
            if (owned && !current.isRecycled) current.recycle()
            throw e
        } catch (e: IllegalArgumentException) {
            if (owned && !current.isRecycled) current.recycle()
            throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.render: ${e.message}")
        } catch (e: Throwable) {
            if (owned && !current.isRecycled) current.recycle()
            throw BakeNativeModuleError("E_FAILED", "PhotoEditor.render: ${e.message ?: e}")
        }
    }

    override suspend fun save(handle: String, output: PhotoOutput) = withContext(ioDispatcher) {
        val format: PhotoFormat
        val jpegQuality: Int
        val outputFile: File
        try {
            format = resolveOutputFormat(output.format)
            jpegQuality = resolveJpegQuality(output.quality)
            cacheDirectory.mkdirs()
            outputFile = resolveCacheOutputFile(output.uri, cacheDirectory)
        } catch (e: IllegalArgumentException) {
            throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.save: ${e.message}")
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "PhotoEditor.save: ${e.message ?: e}")
        }

        val borrowed = borrowRetained(handle)
        try {
            val canonicalCacheRoot = cacheDirectory.canonicalFile.toPath()
            val parent = outputFile.parentFile
                ?: throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.save: invalid output directory.")
            if (!parent.exists()) {
                parent.mkdirs()
            }
            if (!parent.isDirectory || !parent.canonicalFile.toPath().startsWith(canonicalCacheRoot)) {
                throw BakeNativeModuleError("E_ARGUMENT", "PhotoEditor.save: output directory escaped cache directory.")
            }

            val outputPath = outputFile.toPath()
            val stream = try {
                Files.newOutputStream(outputPath, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)
            } catch (_: FileAlreadyExistsException) {
                throw BakeNativeModuleError("E_FAILED", "PhotoEditor.save: output file already exists.")
            } catch (e: IOException) {
                throw BakeNativeModuleError("E_FAILED", "PhotoEditor.save: could not create output file (${e.message ?: e}).")
            }

            try {
                val ok = stream.use { out ->
                    photoEncoder.encode(borrowed.bitmap, format, jpegQuality, out)
                }
                if (!ok) {
                    throw IOException("encoder returned false")
                }
            } catch (e: Throwable) {
                runCatching { Files.deleteIfExists(outputPath) }
                if (e is BakeNativeModuleError) throw e
                throw BakeNativeModuleError("E_FAILED", "PhotoEditor.save: failed to encode photo (${e.message ?: e}).")
            }
        } finally {
            releaseRef(borrowed)
        }
    }

    override fun release(handle: String) {
        val toRecycle = synchronized(lock) {
            val removed = retained.remove(handle) ?: return@synchronized null
            removed.releaseLocked()
        }
        toRecycle?.recycle()
    }

    override fun releaseResources() {
        val toRecycle = ArrayList<Bitmap>()
        synchronized(lock) {
            releaseGeneration += 1
            for (entry in retained.values) {
                entry.releaseLocked()?.let(toRecycle::add)
            }
            retained.clear()
        }
        for (bitmap in toRecycle) {
            bitmap.recycle()
        }
    }

    private companion object {
        fun copyIndependentBitmap(source: Bitmap): Bitmap {
            val config = source.config?.takeIf { it != Bitmap.Config.HARDWARE } ?: Bitmap.Config.ARGB_8888
            val copy = source.copy(config, false)
            if (copy != null && copy !== source) return copy
            val fallback = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
            Canvas(fallback).drawBitmap(source, 0f, 0f, null)
            return fallback
        }

        fun scaleBitmap(source: Bitmap, targetWidth: Int, targetHeight: Int): Bitmap {
            val out = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            val paint = Paint(Paint.FILTER_BITMAP_FLAG)
            canvas.drawBitmap(source, null, Rect(0, 0, targetWidth, targetHeight), paint)
            return out
        }

        fun applyEdit(source: Bitmap, edit: PhotoEdit): Bitmap = when (edit.kind) {
            PhotoEditKind.RESIZE -> {
                val target = resolveResize(source.width, source.height, edit.width, edit.height)
                if (target.width == source.width && target.height == source.height) {
                    source
                } else {
                    scaleBitmap(source, target.width, target.height)
                }
            }
            PhotoEditKind.CROP -> {
                val rect = resolveCrop(
                    currentWidth = source.width,
                    currentHeight = source.height,
                    originX = edit.originX,
                    originY = edit.originY,
                    width = edit.width,
                    height = edit.height,
                )
                Bitmap.createBitmap(source, rect.x, rect.y, rect.width, rect.height)
            }
            PhotoEditKind.HORIZONTAL -> flipBitmap(source, horizontal = true)
            PhotoEditKind.VERTICAL -> flipBitmap(source, horizontal = false)
            PhotoEditKind.ROTATE -> {
                val degrees = resolveRotationDegrees(edit.degrees)
                if (degrees == 0f) source else rotateBitmap(source, degrees)
            }
        }

        fun flipBitmap(source: Bitmap, horizontal: Boolean): Bitmap {
            val w = source.width
            val h = source.height
            val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            if (horizontal) {
                canvas.translate(w.toFloat(), 0f)
                canvas.scale(-1f, 1f)
            } else {
                canvas.translate(0f, h.toFloat())
                canvas.scale(1f, -1f)
            }
            canvas.drawBitmap(source, 0f, 0f, null)
            return out
        }

        fun rotateBitmap(source: Bitmap, degrees: Float): Bitmap {
            val w = source.width
            val h = source.height
            val outSize = rotatedBoundingSize(w, h, degrees)
            val out = Bitmap.createBitmap(outSize.width, outSize.height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            canvas.translate(outSize.width / 2f, outSize.height / 2f)
            canvas.rotate(degrees)
            val isQuarterTurn = degrees == 90f || degrees == 180f || degrees == 270f
            val paint = if (isQuarterTurn) null else Paint(Paint.FILTER_BITMAP_FLAG)
            canvas.drawBitmap(source, -w / 2f, -h / 2f, paint)
            return out
        }
    }
}
