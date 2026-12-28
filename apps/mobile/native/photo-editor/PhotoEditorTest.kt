@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.photoeditor

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import com.bakenative.generated.PhotoEdit
import com.bakenative.generated.PhotoEditKind
import com.bakenative.generated.PhotoOutput
import com.bakenative.generated.PhotoSource
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import java.io.File
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Robolectric JVM tests for PhotoGeometry and PhotoEditorModule: pure geometry/URI/cache-root
 * validation, aspect-fit bounds without upscaling, ordered Canvas transforms, independent immutable
 * handles, exclusive cache-dir JPEG/PNG output, and releaseResources recycling.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PhotoEditorTest {
    private lateinit var context: Context
    private lateinit var testCacheDir: File
    private lateinit var outsideDir: File
    private lateinit var sourceFile: File

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        val runId = UUID.randomUUID().toString()
        testCacheDir = File(context.cacheDir, "photo-editor-$runId").apply { mkdirs() }
        outsideDir = File(context.filesDir, "photo-outside-$runId").apply { mkdirs() }
        sourceFile = File(outsideDir, "camera photo.jpg").apply {
            writeBytes(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xD9.toByte()))
        }
    }

    @After
    fun tearDown() {
        testCacheDir.deleteRecursively()
        outsideDir.deleteRecursively()
    }

    /**
     * 160x80 fixture in display orientation:
     * top-left RED, top-right BLUE, bottom-left GREEN, bottom-right YELLOW.
     */
    private fun quadrantBitmap(width: Int = 160, height: Int = 80): Bitmap {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val halfW = width / 2f
        val halfH = height / 2f
        val paint = Paint()
        paint.color = Color.RED
        canvas.drawRect(0f, 0f, halfW, halfH, paint)
        paint.color = Color.BLUE
        canvas.drawRect(halfW, 0f, width.toFloat(), halfH, paint)
        paint.color = Color.GREEN
        canvas.drawRect(0f, halfH, halfW, height.toFloat(), paint)
        paint.color = Color.YELLOW
        canvas.drawRect(halfW, halfH, width.toFloat(), height.toFloat(), paint)
        return bitmap
    }

    private class FixtureDecoder(
        private val createBitmap: (File, Long?, Long?) -> Bitmap,
    ) : PhotoDecoder {
        val calls = mutableListOf<Triple<File, Long?, Long?>>()
        val decodedBitmaps = mutableListOf<Bitmap>()

        override fun decode(file: File, maxWidth: Long?, maxHeight: Long?): Bitmap {
            calls.add(Triple(file, maxWidth, maxHeight))
            return createBitmap(file, maxWidth, maxHeight).also { decodedBitmaps.add(it) }
        }
    }

    private fun createEditor(
        decoder: PhotoDecoder = FixtureDecoder { _, _, _ -> quadrantBitmap() },
        encoder: PhotoEncoder? = null,
    ): PhotoEditorModule = PhotoEditorModule(
        context = context,
        decoder = decoder,
        encoder = encoder,
        cacheRoot = testCacheDir,
    )

    private fun colorChannelMask(bitmap: Bitmap, x: Int, y: Int): List<Boolean> {
        val pixel = bitmap.getPixel(x, y)
        return listOf(Color.red(pixel) > 128, Color.green(pixel) > 128, Color.blue(pixel) > 128)
    }

    private fun code(block: () -> Unit): String =
        assertThrows(BakeNativeModuleError::class.java, block).code

    private fun cacheUri(relativePath: String): String =
        File(testCacheDir, relativePath).toURI().toString()

    // --- Pure geometry & URI containment tests ---

    @Test
    fun geometryFitBoundsResizeCropRotateAndFormatRules() {
        // Never upscales when bounds exceed image dimensions.
        assertEquals(PixelSize(160, 80), fitWithinBounds(160, 80, 400, 400))
        // Aspect-fit respects the tighter axis.
        assertEquals(PixelSize(80, 40), fitWithinBounds(160, 80, 80, 60))
        assertEquals(PixelSize(40, 20), fitWithinBounds(160, 80, null, 20))
        assertEquals(PixelSize(100, 1), fitWithinBounds(4000, 1, 100, null))
        assertThrows(IllegalArgumentException::class.java) { fitWithinBounds(160, 80, 0, null) }
        assertThrows(IllegalArgumentException::class.java) { fitWithinBounds(160, 80, null, -5) }

        // Resize also aspect-fits and never enlarges.
        assertEquals(PixelSize(40, 40), resolveResize(80, 80, 40, 60))
        assertEquals(PixelSize(20, 40), resolveResize(20, 40, 400, null))
        assertThrows(IllegalArgumentException::class.java) { resolveResize(80, 80, null, null) }

        // Crop validates strict containment.
        assertEquals(CropRect(10, 20, 30, 40), resolveCrop(100, 100, 10, 20, 30, 40))
        assertThrows(IllegalArgumentException::class.java) { resolveCrop(100, 100, 80, 0, 21, 10) }
        assertThrows(IllegalArgumentException::class.java) { resolveCrop(100, 100, Long.MAX_VALUE, 0, 1, 1) }
        assertThrows(IllegalArgumentException::class.java) { resolveCrop(100, 100, null, 0, 10, 10) }

        // Rotation normalization and quarter-turn bounding boxes.
        assertEquals(270f, resolveRotationDegrees(-90.0), 0.0001f)
        assertEquals(0f, resolveRotationDegrees(360.0), 0.0001f)
        assertEquals(PixelSize(80, 160), rotatedBoundingSize(160, 80, 90f))
        assertEquals(PixelSize(80, 160), rotatedBoundingSize(160, 80, 270f))
        assertThrows(IllegalArgumentException::class.java) { resolveRotationDegrees(Double.NaN) }

        // Format and quality validation.
        assertEquals(PhotoFormat.JPEG, resolveOutputFormat("jpeg"))
        assertEquals(PhotoFormat.JPEG, resolveOutputFormat("JPG"))
        assertEquals(PhotoFormat.PNG, resolveOutputFormat("png"))
        assertThrows(IllegalArgumentException::class.java) { resolveOutputFormat("webp") }
        assertEquals(85, resolveJpegQuality(0.85))
        assertEquals(0, resolveJpegQuality(0.0))
        assertEquals(100, resolveJpegQuality(1.0))
        assertThrows(IllegalArgumentException::class.java) { resolveJpegQuality(-0.01) }
        assertThrows(IllegalArgumentException::class.java) { resolveJpegQuality(1.01) }
        assertThrows(IllegalArgumentException::class.java) { resolveJpegQuality(Double.NaN) }
    }

    @Test
    fun localFileUriAndCacheContainmentRejectUnsafeInputs() {
        assertEquals(
            File("/data/user/0/app/cache/camera photo.jpg"),
            resolveLocalFileUri("file:///data/user/0/app/cache/camera%20photo.jpg", isWindows = false),
        )
        assertEquals(
            File("/data/user/0/app/cache/a.png"),
            resolveLocalFileUri("file://localhost/data/user/0/app/cache/a.png", isWindows = false),
        )
        for (bad in listOf(
            "",
            "/data/local/a.jpg",
            "https://example.org/a.jpg",
            "content://media/external/images/1",
            "file://example.org/a.jpg",
            "file:///tmp/a.jpg?v=1",
            "file:///tmp/a.jpg#frag",
            "file:///tmp/a%00b.jpg",
            "file:///tmp/a%2Fb.jpg",
            "file:///tmp/a\\b.jpg",
            "file:///tmp/%ZZ.jpg",
            "file://",
        )) {
            assertThrows("Expected rejection for $bad", IllegalArgumentException::class.java) {
                resolveLocalFileUri(bad, isWindows = false)
            }
        }

        val validOut = resolveCacheOutputFile(cacheUri("nested/out.png"), testCacheDir)
        assertEquals(File(testCacheDir.canonicalFile, "nested/out.png"), validOut)
        assertThrows(IllegalArgumentException::class.java) {
            resolveCacheOutputFile(File(outsideDir, "escape.png").toURI().toString(), testCacheDir)
        }
        assertThrows(IllegalArgumentException::class.java) {
            resolveCacheOutputFile("${testCacheDir.toURI()}../escape.png", testCacheDir)
        }
        assertThrows(IllegalArgumentException::class.java) {
            resolveCacheOutputFile("${testCacheDir.toURI()}%2e%2e/escape.png", testCacheDir)
        }
        assertThrows(IllegalArgumentException::class.java) {
            resolveCacheOutputFile(testCacheDir.toURI().toString(), testCacheDir)
        }
    }

    @Test
    fun decodesAnEncodedFileAtTheRequestedBoundsAndPreservesItsPixels() = runBlocking {
        val original = quadrantBitmap()
        sourceFile.outputStream().use { check(original.compress(Bitmap.CompressFormat.JPEG, 95, it)) }
        original.recycle()
        val before = sourceFile.readBytes()
        val editor = PhotoEditorModule(context)
        try {
            val photo = editor.render(
                PhotoSource(uri = sourceFile.toURI().toString(), maxWidth = 80L),
                emptyList(),
            )
            assertEquals(80L, photo.width)
            assertEquals(40L, photo.height)
            val file = File(testCacheDir, "decoded.png")
            editor.save(photo.handle, PhotoOutput(file.toURI().toString(), "png", 1.0))
            editor.release(photo.handle)
            val pixels = BitmapFactory.decodeFile(file.path)
            assertEquals(80, pixels.width)
            assertEquals(40, pixels.height)
            assertEquals(listOf(true, false, false), colorChannelMask(pixels, 10, 10))
            assertEquals(listOf(false, false, true), colorChannelMask(pixels, 60, 10))
            pixels.recycle()
            assertTrue(before.contentEquals(sourceFile.readBytes()))
        } finally {
            editor.releaseResources()
        }
    }

    // --- Module transform, lifecycle, and encoding tests ---

    @Test
    fun orderedTransformsIndependentHandlesAndReleaseResources() = runBlocking {
        val decoder = FixtureDecoder { _, _, _ -> quadrantBitmap() }
        val editor = createEditor(decoder = decoder)

        // Source bounds larger than fixture never upscale.
        val source = editor.render(
            PhotoSource(uri = sourceFile.toURI().toString(), maxHeight = 400L),
            emptyList(),
        )
        assertEquals(160L, source.width)
        assertEquals(80L, source.height)
        assertEquals(listOf(Triple(sourceFile, null, 400L)), decoder.calls)

        // Ordered pipeline matching iOS/macOS contract:
        // [R,B / G,Y] -> horizontal [B,R / Y,G] -> crop left [B / Y] -> vertical [Y / B]
        // -> rotate +90 CW [B | Y] -> resize(40, 60) => 40x40.
        val edited = editor.render(
            PhotoSource(handle = source.handle),
            listOf(
                PhotoEdit(kind = PhotoEditKind.HORIZONTAL),
                PhotoEdit(kind = PhotoEditKind.CROP, originX = 0L, originY = 0L, width = 80L, height = 80L),
                PhotoEdit(kind = PhotoEditKind.VERTICAL),
                PhotoEdit(kind = PhotoEditKind.ROTATE, degrees = 90.0),
                PhotoEdit(kind = PhotoEditKind.RESIZE, width = 40L, height = 60L),
            ),
        )
        assertNotEquals(source.handle, edited.handle)
        assertEquals(40L, edited.width)
        assertEquals(40L, edited.height)

        // Source handle was never mutated by editing into a derived handle.
        val originalOut = File(testCacheDir, "original.png")
        editor.save(source.handle, PhotoOutput(originalOut.toURI().toString(), "png", 1.0))
        val originalDecoded = BitmapFactory.decodeFile(originalOut.path)
        assertNotNull(originalDecoded)
        assertEquals(160, originalDecoded.width)
        assertEquals(80, originalDecoded.height)
        assertEquals(listOf(true, false, false), colorChannelMask(originalDecoded, 20, 20))
        originalDecoded.recycle()

        // Releasing source twice is safe and leaves derived handle intact and saveable.
        editor.release(source.handle)
        editor.release(source.handle)
        assertTrue(decoder.decodedBitmaps.single().isRecycled)
        assertEquals("E_NOT_FOUND", code {
            runBlocking { editor.render(PhotoSource(handle = source.handle), emptyList()) }
        })

        val editedOut = File(testCacheDir, "sub/edited.png")
        editor.save(edited.handle, PhotoOutput(editedOut.toURI().toString(), "png", 0.9))
        val editedDecoded = BitmapFactory.decodeFile(editedOut.path)
        assertNotNull(editedDecoded)
        assertEquals(40, editedDecoded.width)
        assertEquals(40, editedDecoded.height)
        assertEquals(listOf(false, false, true), colorChannelMask(editedDecoded, 10, 20))
        assertEquals(listOf(true, true, false), colorChannelMask(editedDecoded, 30, 20))
        editedDecoded.recycle()

        // Saving does not release the handle; a JPEG save from the same handle still succeeds.
        val jpegOut = File(testCacheDir, "edited.jpg")
        editor.save(edited.handle, PhotoOutput(jpegOut.toURI().toString(), "jpeg", 0.85))
        assertTrue(jpegOut.length() > 0L)
        val jpegDecoded = BitmapFactory.decodeFile(jpegOut.path)
        assertNotNull(jpegDecoded)
        assertEquals(40, jpegDecoded.width)
        assertEquals(40, jpegDecoded.height)
        jpegDecoded.recycle()

        // releaseResources drops every remaining retained handle.
        editor.releaseResources()
        assertEquals("E_NOT_FOUND", code {
            runBlocking {
                editor.save(edited.handle, PhotoOutput(cacheUri("after-release.png"), "png", 1.0))
            }
        })
    }

    @Test
    fun negativeRotationLeadingResizeBoundAndIndependentNoOpClone() = runBlocking {
        val decoder = FixtureDecoder { _, _, _ -> quadrantBitmap() }
        val editor = createEditor(decoder = decoder)

        val rotated = editor.render(
            PhotoSource(uri = sourceFile.toURI().toString()),
            listOf(
                PhotoEdit(kind = PhotoEditKind.RESIZE, height = 20L),
                PhotoEdit(kind = PhotoEditKind.ROTATE, degrees = -90.0),
                PhotoEdit(kind = PhotoEditKind.RESIZE, width = 400L),
            ),
        )
        // Leading resize height=20 was forwarded as decode bound.
        assertEquals(listOf(Triple(sourceFile, null, 20L)), decoder.calls)
        assertEquals(20L, rotated.width)
        assertEquals(40L, rotated.height)

        val outFile = File(testCacheDir, "rotated.png")
        editor.save(rotated.handle, PhotoOutput(outFile.toURI().toString(), "png", 1.0))
        val img = BitmapFactory.decodeFile(outFile.path)
        assertNotNull(img)
        // Top-right BLUE rotates counter-clockwise to top-left.
        assertEquals(listOf(false, false, true), colorChannelMask(img, 5, 10))
        img.recycle()

        // Cloning with empty edits produces a truly independent handle.
        val clone = editor.render(PhotoSource(handle = rotated.handle), emptyList())
        assertNotEquals(rotated.handle, clone.handle)
        editor.release(rotated.handle)
        val cloneOut = File(testCacheDir, "clone.png")
        editor.save(clone.handle, PhotoOutput(cloneOut.toURI().toString(), "png", 1.0))
        assertTrue(cloneOut.length() > 0L)
        editor.releaseResources()
    }

    @Test
    fun concurrentSavesAreExclusiveAndFailedEncodeCleansUpPartialFile() = runBlocking {
        val editor = createEditor()
        val photo = editor.render(PhotoSource(uri = sourceFile.toURI().toString()), emptyList())
        val sharedOut = File(testCacheDir, "shared.png")
        val output = PhotoOutput(sharedOut.toURI().toString(), "png", 1.0)

        val results = listOf(
            async(Dispatchers.IO) { runCatching { editor.save(photo.handle, output) }.isSuccess },
            async(Dispatchers.IO) { runCatching { editor.save(photo.handle, output) }.isSuccess },
        ).awaitAll()
        assertEquals(1, results.count { it })
        assertTrue(sharedOut.isFile && sharedOut.length() > 0L)

        // Re-saving to the existing file fails without overwriting its bytes.
        val originalBytes = sharedOut.readBytes()
        assertEquals("E_FAILED", code { runBlocking { editor.save(photo.handle, output) } })
        assertEquals(originalBytes.toList(), sharedOut.readBytes().toList())
        editor.releaseResources()

        // Failed encoder removes the newly created partial file.
        val failingEditor = createEditor(
            encoder = object : PhotoEncoder {
                override fun encode(
                    bitmap: Bitmap,
                    format: PhotoFormat,
                    jpegQuality: Int,
                    output: OutputStream,
                ): Boolean {
                    output.write(byteArrayOf(1, 2, 3))
                    return false
                }
            },
        )
        val photo2 = failingEditor.render(PhotoSource(uri = sourceFile.toURI().toString()), emptyList())
        val partialOut = File(testCacheDir, "partial.jpg")
        assertEquals("E_FAILED", code {
            runBlocking {
                failingEditor.save(photo2.handle, PhotoOutput(partialOut.toURI().toString(), "jpeg", 0.8))
            }
        })
        assertFalse(partialOut.exists())
        failingEditor.releaseResources()
    }

    @Test
    fun errorCleanupRecyclesDecodedBitmapAndReleaseResourcesPreventsInFlightLeak() = runBlocking {
        val decoder = FixtureDecoder { _, _, _ -> quadrantBitmap() }
        val editor = createEditor(decoder = decoder)

        // Invalid edit after decode must recycle the decoded bitmap instead of leaking it.
        assertEquals("E_ARGUMENT", code {
            runBlocking {
                editor.render(
                    PhotoSource(uri = sourceFile.toURI().toString()),
                    listOf(PhotoEdit(kind = PhotoEditKind.CROP, originX = 0L, originY = 0L, width = 999L, height = 10L)),
                )
            }
        })
        assertTrue(decoder.decodedBitmaps.single().isRecycled)

        // If releaseResources runs mid-render, the in-flight bitmap is recycled and not retained.
        val decodeStarted = CountDownLatch(1)
        val allowFinish = CountDownLatch(1)
        lateinit var inFlightBitmap: Bitmap
        val slowEditor = createEditor(
            decoder = FixtureDecoder { _, _, _ ->
                decodeStarted.countDown()
                assertTrue(allowFinish.await(5, TimeUnit.SECONDS))
                quadrantBitmap().also { inFlightBitmap = it }
            },
        )
        val deferred = async(Dispatchers.IO) {
            runCatching { slowEditor.render(PhotoSource(uri = sourceFile.toURI().toString()), emptyList()) }
        }
        assertTrue(decodeStarted.await(5, TimeUnit.SECONDS))
        slowEditor.releaseResources()
        allowFinish.countDown()
        val result = deferred.await()
        assertEquals("E_FAILED", code { result.getOrThrow() })
        assertTrue(inFlightBitmap.isRecycled)
    }

    @Test
    fun jsInvokeBridgeAndInvalidInputsFailClosed() {
        val editor = createEditor()
        @Suppress("UNCHECKED_CAST")
        val pixels = editor.invokeAsync(
            "render",
            mapOf("uri" to sourceFile.toURI().toString(), "maxWidth" to 80),
            emptyList<Any>(),
        ) as Map<String, Any?>
        val handle = pixels["handle"] as String
        assertEquals(80.0, pixels["width"])
        assertEquals(40.0, pixels["height"])

        val outFile = File(testCacheDir, "bridge.jpg")
        editor.invokeAsync(
            "save",
            handle,
            mapOf("uri" to outFile.toURI().toString(), "format" to "jpeg", "quality" to 0.9),
        )
        assertTrue(outFile.isFile && outFile.length() > 0L)

        // Reject invalid sources, outside-cache output, bad format, and out-of-range quality.
        assertEquals("E_ARGUMENT", code { editor.invokeAsync("render", emptyMap<String, Any>(), emptyList<Any>()) })
        assertEquals("E_ARGUMENT", code {
            editor.invokeAsync(
                "render",
                mapOf("uri" to sourceFile.toURI().toString(), "handle" to handle),
                emptyList<Any>(),
            )
        })
        assertEquals("E_NOT_FOUND", code {
            editor.invokeAsync(
                "render",
                mapOf("uri" to File(outsideDir, "missing.jpg").toURI().toString()),
                emptyList<Any>(),
            )
        })
        assertEquals("E_ARGUMENT", code {
            editor.invokeAsync(
                "save",
                handle,
                mapOf("uri" to File(outsideDir, "outside.png").toURI().toString(), "format" to "png", "quality" to 1.0),
            )
        })
        assertEquals("E_ARGUMENT", code {
            editor.invokeAsync(
                "save",
                handle,
                mapOf("uri" to cacheUri("bad.webp"), "format" to "webp", "quality" to 1.0),
            )
        })
        assertEquals("E_ARGUMENT", code {
            editor.invokeAsync(
                "save",
                handle,
                mapOf("uri" to cacheUri("bad-q.jpg"), "format" to "jpeg", "quality" to 1.5),
            )
        })

        editor.invoke("release", handle)
        assertEquals("E_NOT_FOUND", code {
            editor.invokeAsync(
                "save",
                handle,
                mapOf("uri" to cacheUri("gone.png"), "format" to "png", "quality" to 1.0),
            )
        })
    }
}
