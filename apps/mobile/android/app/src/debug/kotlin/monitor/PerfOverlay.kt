package com.bakenative.debug

import android.content.Context
import android.os.Debug
import android.os.Process
import android.view.Choreographer
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.FrameLayout
import com.bakenative.BakeNativeRootView
import java.util.concurrent.Executors
import kotlin.math.hypot
import kotlin.math.roundToInt

/** Only the panel consumes touches. The transparent parent tracks window bounds and insets. */
internal class PerfOverlay(context: Context, private val history: PerfHistory) : FrameLayout(context), Choreographer.FrameCallback {
    private val samples = PerfSamples(history.frames)
    private val worker = Executors.newSingleThreadExecutor()
    private val choreographer = Choreographer.getInstance()
    private var nextRead = 0L
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private var downX = 0f
    private var downY = 0f
    private var initialX = 0f
    private var initialY = 0f
    private var dragging = false
    private val panel = PerfPanel(context, history)

    init {
        panel.setOnClickListener { history.expanded = !history.expanded; render() }
        panel.setOnTouchListener { _, event -> drag(event) }
        addView(panel, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.START))
        setOnApplyWindowInsetsListener { _, insets ->
            // The app's content may already have consumed the dispatched insets.
            val safe = rootWindowInsets ?: insets
            @Suppress("DEPRECATION")
            setPadding(safe.systemWindowInsetLeft + dp(8), safe.systemWindowInsetTop + dp(8),
                safe.systemWindowInsetRight + dp(8), safe.systemWindowInsetBottom + dp(8))
            insets
        }
    }

    private fun dp(amount: Int) = (resources.displayMetrics.density * amount).roundToInt()

    private fun drag(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.rawX
                downY = event.rawY
                initialX = panel.x
                initialY = panel.y
                dragging = false
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = event.rawX - downX
                val dy = event.rawY - downY
                if (hypot(dx, dy) > slop) dragging = true
                if (dragging) {
                    place(initialX + dx, initialY + dy)
                    history.left = panel.x
                    history.bottom = panel.y + panel.height
                }
            }
            MotionEvent.ACTION_UP -> if (!dragging) panel.performClick()
        }
        return true
    }

    private fun place(x: Float, y: Float) {
        panel.x = x.coerceAtMost((width - paddingRight - panel.width).toFloat()).coerceAtLeast(paddingLeft.toFloat())
        panel.y = y.coerceAtMost((height - paddingBottom - panel.height).toFloat()).coerceAtLeast(paddingTop.toFloat())
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        place(history.left ?: paddingLeft.toFloat(), (history.bottom ?: (height - paddingBottom).toFloat()) - panel.height)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        requestApplyInsets()
        choreographer.postFrameCallback(this)
    }

    override fun onDetachedFromWindow() {
        choreographer.removeFrameCallback(this)
        worker.shutdownNow()
        super.onDetachedFromWindow()
    }

    override fun doFrame(frameTimeNanos: Long) {
        val hz = display?.refreshRate ?: 60f
        if (samples.record(frameTimeNanos, hz)) {
            if (frameTimeNanos >= nextRead) {
                nextRead = frameTimeNanos + 1_000_000_000L
                worker.execute {
                    Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
                    val mib = Debug.getPss() / 1024.0
                    val time = System.nanoTime() / 1e9
                    context.mainExecutor.execute {
                        if (isAttachedToWindow && mib > 0) {
                            history.append(mib, time)
                            render()
                        }
                    }
                }
            }
            render()
        }
        choreographer.postFrameCallback(this)
    }

    private fun render() {
        val root = rootView.visibleBakeRoot()
        val name = root?.bundleAssetPrefix?.trimEnd('/')?.substringAfterLast('/')
            ?: root?.bundleDir?.name ?: "App"
        val now = System.nanoTime() / 1e9
        history.observe(root?.let { System.identityHashCode(it) }, name, now)
        panel.update(display?.refreshRate?.roundToInt() ?: 60, root?.metrics, now)
    }
}

private fun View.visibleBakeRoot(): BakeNativeRootView? {
    if (visibility != View.VISIBLE || alpha == 0f) return null
    if (this is BakeNativeRootView) return takeIf { getGlobalVisibleRect(android.graphics.Rect()) }
    if (this is ViewGroup) for (index in childCount - 1 downTo 0) {
        getChildAt(index).visibleBakeRoot()?.let { return it }
    }
    return null
}
