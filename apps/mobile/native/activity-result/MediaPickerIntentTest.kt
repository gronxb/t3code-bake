@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.activityresult

import android.app.Activity
import android.content.Intent
import android.provider.MediaStore
import com.bakenative.modules.invokeAsync
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MediaPickerIntentTest {
    private fun pick(kind: String, limit: Int, multiple: Boolean = true): Intent {
        lateinit var request: Intent
        val module = ActivityResultModule(RuntimeEnvironment.getApplication(), launcher = {
            request = it
            Pair(Activity.RESULT_CANCELED, null)
        }) { it() }
        module.invokeAsync("pickMedia", mapOf("kind" to kind, "multiple" to multiple, "selectionLimit" to limit))
        return request
    }

    @Test fun mixedSelectionLetsThePhotoPickerOfferBothKinds() {
        val request = pick("all", 3)
        assertEquals(MediaStore.ACTION_PICK_IMAGES, request.action)
        assertNull(request.type)
        assertEquals(3, request.getIntExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, -1))
    }

    @Test fun oneRemainingSlotOpensSingleSelection() {
        val request = pick("images", 1)
        assertEquals("image/*", request.type)
        assertFalse(request.hasExtra(MediaStore.EXTRA_PICK_IMAGES_MAX))
        assertFalse(pick("videos", 3, false).hasExtra(MediaStore.EXTRA_PICK_IMAGES_MAX))
    }

    @Test fun largeLimitsRespectTheDeviceMaximum() {
        val request = pick("videos", Int.MAX_VALUE)
        assertEquals("video/*", request.type)
        assertEquals(MediaStore.getPickImagesMaxLimit(), request.getIntExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, -1))
    }

    @Config(sdk = [29])
    @Test fun documentFallbackKeepsTheMediaFilterAndOneRemainingSlot() {
        val request = pick("all", 1)
        assertEquals(Intent.ACTION_OPEN_DOCUMENT, request.action)
        assertEquals("*/*", request.type)
        assertArrayEquals(arrayOf("image/*", "video/*"), request.getStringArrayExtra(Intent.EXTRA_MIME_TYPES))
        assertFalse(request.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false))
        assertTrue(pick("images", 2).getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false))
    }
}
