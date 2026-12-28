package dev.bakenative.threaddesk

import com.bakenative.BakeNativeCustomViewRegistry
import com.bakenative.generated.registerBakeViews
import android.app.Activity
import android.app.Application
import android.graphics.Bitmap
import android.graphics.RectF
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.ViewConfiguration
import bakenative.app.pdfreader.PageImage
import bakenative.app.pdfreader.PdfLink
import bakenative.app.pdfreader.PdfPage
import java.util.concurrent.TimeUnit
import android.widget.FrameLayout
import bakenative.app.pdfreader.PageZoom
import bakenative.app.pdfreader.PdfReaderView
import bakenative.app.pdfreader.pagePixels
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

class PdfGeometryTest {
    @Test fun rasterKeepsAspectAndBoundsAllocation() {
        assertEquals(600 to 800, pagePixels(300, 400, 600))
        for ((w, h) in listOf(1 to Int.MAX_VALUE, 100 to 100, 50000 to 70000, Int.MAX_VALUE to 1)) {
            val (x, y) = pagePixels(w, h, 8000)
            assertTrue(x in 1..4096 && y in 1..4096)
            assertTrue(x * y * 4 <= 8 * 1024 * 1024)
        }
    }

    @Test fun zoomPreservesTheTappedPointAndBoundsPanning() {
        val zoom = PageZoom().move(400, 800, 2f, 100f, 600f, 0f, 0f)
        assertEquals(50f, zoom.coordinate(100f, zoom.x, 400, 200), 0.001f)
        assertEquals(300f, zoom.coordinate(600f, zoom.y, 800, 400), 0.001f)
        val pan = zoom.move(400, 800, 1f, 0f, 0f, 800f, -900f)
        assertEquals(PageZoom(2f, 0f, -800f), pan)
        assertEquals(PageZoom(), pan.move(400, 800, 0.1f, 200f, 100f, 0f, 0f))
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 35], application = Application::class)
class PdfReaderTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val host = FrameLayout(controller.get()).also { controller.get().setContentView(it) }
    private val reader: PdfReaderView = run {
        registerBakeViews()
        val id = BakeNativeCustomViewRegistry.typeIdFor("PdfReader")
        BakeNativeCustomViewRegistry.create(id, controller.get()) as PdfReaderView
    }
    private val events = mutableListOf<String>()

    @org.junit.After fun closeHost() {
        controller.pause().stop().destroy()
        BakeNativeCustomViewRegistry.unregister("PdfReader")
    }

    @Test fun tapMapsIntoPagePointsAndDoesNotCarryOverToARecycledPage() {
        val page = PdfPage(controller.get()) { events.add(it) }
        host.addView(page, 400, 800)
        val bitmap = Bitmap.createBitmap(100, 200, Bitmap.Config.ARGB_8888)
        page.display(PageImage(bitmap, 200, 400, listOf(PdfLink(listOf(RectF(45f, 95f, 55f, 105f)), "../manual"))))
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        page.layout(0, 0, 400, 800)
        fun tap() {
            val now = SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(now, now, action, 100f, 200f, 0)
                page.dispatchTouchEvent(event)
                event.recycle()
            }
        }
        val delay = ViewConfiguration.getDoubleTapTimeout().toLong() + 50
        tap()
        main.idleFor(delay, TimeUnit.MILLISECONDS)
        assertEquals(listOf("../manual"), events)
        tap()
        page.ticket++
        main.idleFor(delay, TimeUnit.MILLISECONDS)
        assertEquals(listOf("../manual"), events)
    }

    private fun awaitSingleFailure() {
        val deadline = System.nanoTime() + 3_000_000_000L
        while (events.isEmpty() && System.nanoTime() < deadline) {
            Thread.sleep(10)
            shadowOf(Looper.getMainLooper()).idle()
        }
        assertEquals(listOf("error"), events)
    }

    @Test fun remoteSourceFailsOnceWithoutTryingToFetchOrPromptingForAPassword() {
        reader.setCustomEventEmitter { name, _ -> events.add(name) }
        val request = """{"uri":"https://invalid.example/report.pdf","password":"example"}"""
        reader.applyCustomPayload(request)
        assertTrue(events.isEmpty())
        host.addView(reader)
        reader.applyCustomPayload(request)
        awaitSingleFailure()
        host.removeView(reader)
        assertNull(reader.adapter)
    }

    @Test fun supersededFailureDoesNotReplaceTheNewView() {
        reader.setCustomEventEmitter { name, _ -> events.add(name) }
        host.addView(reader)
        reader.applyCustomPayload("""{"uri":"file:///does-not-exist.pdf"}""")
        host.removeView(reader)
        // The second worker response is queued after any response from the detached reader.
        reader.applyCustomPayload("""{"uri":"file:///second-missing.pdf"}""")
        host.addView(reader)
        awaitSingleFailure()
        host.removeView(reader)
    }
}
