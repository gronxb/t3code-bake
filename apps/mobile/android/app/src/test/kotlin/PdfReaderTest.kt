package dev.bakenative.threaddesk

import android.app.Activity
import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.RectF
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import com.bakenative.BakeView
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.FrameLayout
import bakenative.app.pdfreader.PageImage
import bakenative.app.pdfreader.PageZoom
import bakenative.app.pdfreader.PdfLink
import bakenative.app.pdfreader.PdfPage
import bakenative.app.pdfreader.PdfReaderView
import bakenative.app.pdfreader.PdfSupport
import bakenative.app.pdfreader.pagePixels
import com.bakenative.BakeNativeCustomViewRegistry
import com.bakenative.generated.registerBakeViews
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

class PdfSupportTest {
    @Test fun onlyCheckExtensionOnAndroid12Through14() {
        for (api in 28..30) assertEquals(PdfSupport.BASIC, PdfSupport.select(api) { error("pre-S") })
        for (api in 35..37) assertEquals(PdfSupport.PLATFORM, PdfSupport.select(api) { error("built in") })
    }

    @Test fun passwordAndLinksRequireSExtension13() {
        for (api in 31..34) {
            for (version in listOf(0, 12))
                assertEquals(PdfSupport.BASIC, PdfSupport.select(api) { version })
            for (version in listOf(13, 19))
                assertEquals(PdfSupport.EXTENSION, PdfSupport.select(api) { version })
        }
    }
}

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
@Config(sdk = [29, 34, 35], application = Application::class)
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

    @Test fun asynchronousAdapterAndPageSizeReachTheReaderInsideABakeView() {
        val parent = BakeView(controller.get())
        host.addView(parent, 500, 900)
        parent.addView(reader)
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        fun frame(w: Int) {
            reader.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(600, View.MeasureSpec.EXACTLY))
            reader.layout(10, 20, 10 + w, 620)
        }
        frame(400)
        main.idle()
        val widths = mutableListOf<Int>()
        val page = PdfPage(controller.get()) {}
        page.onViewport = { widths.add(it) }
        reader.adapter = object : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
            override fun getItemCount() = 1
            override fun onCreateViewHolder(parent: ViewGroup, type: Int) =
                object : RecyclerView.ViewHolder(page) {}
            override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) = Unit
        }
        main.idleFor(50, TimeUnit.MILLISECONDS)
        assertEquals(1, reader.childCount)
        assertEquals(560, page.height)
        page.display(PageImage(Bitmap.createBitmap(20, 10, Bitmap.Config.ARGB_8888), 200, 100, emptyList()))
        main.idleFor(50, TimeUnit.MILLISECONDS)
        assertEquals(200, page.height)
        frame(300)
        main.idleFor(50, TimeUnit.MILLISECONDS)
        assertEquals(150, page.height)
        assertEquals(listOf(400, 300), widths)
        assertEquals(10, reader.left)
        assertEquals(20, reader.top)
        parent.removeView(reader)
    }

    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    @Test fun pagesAreClippedToTheReaderWhenTheParentDoesNotClipChildren() {
        val canvas = Canvas(Bitmap.createBitmap(500, 800, Bitmap.Config.ARGB_8888))
        val original = canvas.clipBounds
        var duringDraw: Rect? = null
        reader.addItemDecoration(object : RecyclerView.ItemDecoration() {
            override fun onDraw(c: Canvas, parent: RecyclerView, state: RecyclerView.State) {
                duringDraw = c.clipBounds
            }
        })
        reader.measure(View.MeasureSpec.makeMeasureSpec(300, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(600, View.MeasureSpec.EXACTLY))
        reader.layout(0, 0, 300, 600)
        reader.draw(canvas)
        assertEquals(Rect(0, 0, 300, 600), duringDraw)
        assertEquals(original, canvas.clipBounds)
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
