package bakenative.app.activityresult

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import com.bakenative.generated.CameraCaptureOptions
import com.bakenative.generated.CaptureKind
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.net.URI
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CameraCaptureTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()

    @org.junit.Before fun attachProvider() {
        requireNotNull(activity.contentResolver.acquireContentProviderClient(activity.packageName + ".attachments")).close()
    }

    @org.junit.After fun closeActivity() {
        controller.pause().stop().destroy()
    }

    @Test fun okWithNoResponseIntentUsesTheFullSizeFile() = runBlocking {
        for (kind in listOf(CaptureKind.PHOTO, CaptureKind.VIDEO)) {
            val bytes = byteArrayOf(5, 7, 8, 11)
            val module = ActivityResultModule(activity, launcher = { intent ->
                val uri = requireNotNull(intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT, Uri::class.java))
                assertEquals("content", uri.scheme)
                assertEquals(activity.packageName + ".attachments", uri.authority)
                assertEquals(uri, intent.clipData!!.getItemAt(0).uri)
                assertTrue(intent.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0)
                val file = File(activity.cacheDir, "camera-output/" + uri.lastPathSegment)
                assertTrue(file.isFile)
                requireNotNull(activity.contentResolver.openOutputStream(uri)).use { it.write(bytes) }
                Activity.RESULT_OK to null
            })
            val result = module.captureMedia(CameraCaptureOptions(kind = kind))
            assertFalse(result.canceled)
            val asset = result.assets.single()
            assertEquals(if (kind == CaptureKind.PHOTO) "image/jpeg" else "video/mp4", asset.mimeType)
            assertEquals(bytes.size.toLong(), asset.size)
            val saved = File(URI(asset.uri))
            assertArrayEquals(bytes, saved.readBytes())
            assertTrue(saved.delete())
        }
    }

    @Test fun cancellationAndLaunchFailureCleanUpTheCapture() = runBlocking {
        for (fail in listOf(false,true)) {
            lateinit var output: File
            val module = ActivityResultModule(activity, launcher = { intent ->
                val uri = requireNotNull(intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT, Uri::class.java))
                output = File(activity.cacheDir, "camera-output/" + uri.lastPathSegment)
                output.writeText("partial")
                if (fail) throw BakeNativeModuleError("E_FAILED","failed to launch")
                Activity.RESULT_CANCELED to null
            })
            if (fail) {
                val error = runCatching { module.captureMedia(null) }.exceptionOrNull()
                assertTrue(error is BakeNativeModuleError)
            } else assertTrue(module.captureMedia(null).canceled)
            assertFalse(output.exists())
        }
    }
}
