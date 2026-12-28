package dev.bakenative.threaddesk

import android.app.Activity
import android.app.Application
import android.content.Intent
import bakenative.app.activityresult.ActivityResultModule
import bakenative.app.documentviewer.DocumentViewerModule
import java.io.File
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 34], application = Application::class)
class DocumentViewerTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()

    @org.junit.Before fun attachProvider() {
        // Attach the manifest provider to this test's application and cache directory.
        requireNotNull(activity.contentResolver.acquireContentProviderClient(activity.packageName + ".attachments")).close()
    }

    @org.junit.After fun closeActivity() {
        controller.pause().stop().destroy()
    }
    private val viewer = DocumentViewerModule(activity)

    private fun open(file: File): MutableList<Result<Unit>> {
        val answers = mutableListOf<Result<Unit>>()
        val call: suspend () -> Unit = { viewer.openFile(file.toURI().toASCIIString(), "text/plain") }
        call.startCoroutine(object : Continuation<Unit> {
            override val context = EmptyCoroutineContext
            override fun resumeWith(result: Result<Unit>) { answers.add(result) }
        })
        return answers
    }

    @Test fun onlyTheStagedFileIsReadableUntilTheViewerReturns() {
        val folder = File(activity.cacheDir, "dev.bakenative.threaddesk/t3-attachment-downloads/one")
        folder.mkdirs()
        val file = File(folder, "a%20 #%3F.txt").apply { writeText("preview") }
        val answers = open(file)
        answers.firstOrNull()?.getOrThrow()
        val started = shadowOf(activity).nextStartedActivityForResult
        assertTrue(answers.isEmpty())
        assertEquals(Intent.ACTION_VIEW, started.intent.action)
        assertEquals("text/plain", started.intent.type)
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, started.intent.flags)
        val uri = requireNotNull(started.intent.data)
        assertEquals("content", uri.scheme)
        assertEquals(activity.packageName + ".attachments", uri.authority)
        assertEquals(file.name, uri.lastPathSegment)
        assertEquals("preview", activity.contentResolver.openInputStream(uri)!!.bufferedReader().use { it.readText() })
        assertTrue(open(file).single().isFailure)
        assertTrue(answers.isEmpty())
        ActivityResultModule.onActivityResult(started.requestCode, Activity.RESULT_CANCELED, null)
        assertTrue(answers.single().isSuccess)
    }

    @Test fun otherCachedFilesCannotBeHandedOff() {
        val file = File(activity.cacheDir, "draft.txt").apply { writeText("private") }
        assertTrue(open(file).single().isFailure)
        assertNull(shadowOf(activity).nextStartedActivityForResult)
    }
}
