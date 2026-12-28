package bakenative.app.pdfreader

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View

@SuppressLint("ViewConstructor", "ClickableViewAccessibility")
internal class PdfPage(context: Context, private val link: (String) -> Unit) : View(context) {
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val destination = Rect()
    private var zoom = PageZoom()
    private var image: PageImage? = null
    var doubleTap = false
    @Volatile var ticket = 0

    private var renderedWidth = 0
    var onViewport: ((Int) -> Unit)? = null
        set(value) {
            field = value
            renderedWidth = 0
            requestLayout()
        }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        if (width > 0 && width != renderedWidth) {
            renderedWidth = width
            zoom = PageZoom()
            onViewport?.invoke(width)
        }
    }

    fun display(value: PageImage?) {
        image = value
        zoom = PageZoom()
        requestLayout()
        invalidate()
    }

    override fun onMeasure(widthSpec: Int, heightSpec: Int) {
        val w = MeasureSpec.getSize(widthSpec)
        val h = image?.let { w.toDouble() * it.height / it.width } ?: (w * 1.4)
        setMeasuredDimension(w, h.toInt().coerceIn(maxOf(1, w / 16), maxOf(1, w * 16)))
    }

    override fun onDraw(canvas: Canvas) {
        val page = image ?: return
        val saved = canvas.save()
        canvas.translate(zoom.x, zoom.y)
        canvas.scale(zoom.scale, zoom.scale)
        destination.set(0, 0, width, height)
        canvas.drawBitmap(page.bitmap, null, destination, paint)
        canvas.restoreToCount(saved)
    }

    private val pinch = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(d: ScaleGestureDetector): Boolean {
            zoom = zoom.move(width, height, d.scaleFactor, d.focusX, d.focusY, 0f, 0f)
            invalidate()
            return true
        }
    }).apply { isQuickScaleEnabled = false }

    private var touchTicket = -1
    private val taps = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent): Boolean {
            touchTicket = ticket
            return true
        }
        override fun onDoubleTap(e: MotionEvent): Boolean {
            if (!doubleTap) return false
            zoom = if (zoom.scale > 1f) PageZoom()
                else zoom.move(width, height, 2f, e.x, e.y, 0f, 0f)
            invalidate()
            return true
        }

        override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
            if (ticket != touchTicket || !isAttachedToWindow) return false
            val page = image ?: return false
            val x = zoom.coordinate(e.x, zoom.x, width, page.width)
            val y = zoom.coordinate(e.y, zoom.y, height, page.height)
            val target = page.links.firstOrNull { it.bounds.any { rect -> rect.contains(x, y) } }
                ?: return false
            link(target.url)
            return true
        }

        override fun onScroll(start: MotionEvent?, e: MotionEvent, dx: Float, dy: Float): Boolean {
            if (pinch.isInProgress || zoom.scale == 1f) return false
            val next = zoom.move(width, height, 1f, 0f, 0f, -dx, -dy)
            if (next.y == zoom.y && kotlin.math.abs(dy) > kotlin.math.abs(dx))
                parent?.requestDisallowInterceptTouchEvent(false)
            zoom = next
            invalidate()
            return true
        }
    })

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.pointerCount > 1 || event.actionMasked == MotionEvent.ACTION_DOWN && zoom.scale > 1f)
            parent?.requestDisallowInterceptTouchEvent(true)
        pinch.onTouchEvent(event)
        taps.onTouchEvent(event)
        return true
    }
}
