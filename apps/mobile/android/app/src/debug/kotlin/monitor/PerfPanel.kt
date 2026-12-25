package com.bakenative.debug

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.view.View
import com.bakenative.BakeNativeMetrics
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.roundToInt

/** All chart coordinates are dp. Leave a larger touch target around the 24 dp capsule. */
internal class PerfPanel(context: Context, private val history: PerfHistory) : View(context) {
    private val density = resources.displayMetrics.density
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val bold = Typeface.create(Typeface.DEFAULT, 600, false)
    private val accent = Color.rgb(255, 158, 10)
    private val secondary = Color.argb(180, 255, 255, 255)
    private val grid = Color.argb(42, 255, 255, 255)
    private val blue = Color.rgb(120, 214, 250)
    private var now = 0.0
    private var hz = 60
    private var title = ""
    private var capsule = ""
    private var memory = ""
    private var change = ""
    private var footer = emptyList<String>()
    private var frameStats = ""
    private var fpsStats = ""
    private var memoryStats = ""
    private var percentile = ""
    private val expanded get() = history.expanded

    private fun fmt(pattern: String, vararg args: Any) = pattern.format(Locale.US, *args)

    fun update(refresh: Int, metrics: BakeNativeMetrics?, time: Double) {
        now = time
        hz = refresh
        val sample = history.frames.lastOrNull()
        title = "${sample?.fps ?: "—"} / $hz FPS"
        memory = history.memory.lastOrNull()?.let { fmt("%.1f MiB", it) } ?: "— MiB"
        val delta = history.delta?.let { fmt("%+.1f", it) }
        capsule = "$title · $memory" + if (history.entry != null && delta != null) " ($delta)" else ""
        change = "${delta ?: "—"} MiB since " + if (history.entry == null) "monitor start" else "open"
        percentile = sample?.let { fmt("%.1f ms p95", it.p95) } ?: "Collecting…"
        frameStats = sample?.let { fmt("max %.1f ms · ~%d missed", it.peak, it.missed) } ?: ""
        fpsStats = history.frames.minOfOrNull { it.fps }?.let { "min $it" } ?: ""
        memoryStats = if (history.memory.isEmpty()) "" else fmt("min %.1f · max %.1f", history.memory.min(), history.memory.max())
        footer = metrics?.let { m ->
            listOf(
                fmt("First commit %.2f · Layout %.2f ms", m.firstCommitMs, m.lastLayoutMs),
                fmt("Hermes %.1f · Eval %.1f ms", m.hermesCreateMs, m.evalMs),
                "Adopted ${m.adoptedNodes} · New views ${m.viewsCreatedOnAdopt}",
            )
        } ?: emptyList()
        contentDescription = if (expanded) {
            listOf(title, percentile, frameStats, "UI FPS $fpsStats", "PSS $memory", change, *history.marks.map { it.label }.toTypedArray(), *footer.toTypedArray()).joinToString("\n")
        } else capsule
        val w = if (expanded) 248 else ceil(measure(capsule, 12f) + 78).toInt()
        val h = if (!expanded) 44 else if (footer.isEmpty()) 262 else 318
        val params = layoutParams
        val px = (w * density).roundToInt()
        val py = (h * density).roundToInt()
        if (params.width != px || params.height != py) {
            params.width = px
            params.height = py
            layoutParams = params
        }
        invalidate()
    }

    private fun measure(text: String, size: Float): Float {
        paint.textSize = size
        paint.typeface = bold
        return paint.measureText(text)
    }

    override fun onDraw(c: Canvas) {
        val scale = minOf(density, width / (layoutParams.width / density), height / (layoutParams.height / density))
        c.scale(scale, scale)
        val w = layoutParams.width / density
        val h = if (expanded) layoutParams.height / density else 24f
        if (!expanded) c.translate(0f, 10f)
        paint.color = Color.argb(230, 18, 18, 20)
        c.drawRoundRect(.5f, .5f, w - .5f, h - .5f, 12f, 12f, paint)
        paint.color = Color.argb(26, 255, 255, 255)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1f
        c.drawRoundRect(.5f, .5f, w - .5f, h - .5f, 12f, 12f, paint)
        paint.style = Paint.Style.FILL
        if (!expanded) {
            text(c, capsule, 12f, 16f, 12f, true)
            bars(c, w - 60, 5f, 48f, 14f, 16)
            return
        }
        text(c, title, 12f, 27f, 14f, true)
        text(c, percentile, 236f, 27f, 11f, true, secondary, true)
        section(c, "FRAME", 50f, frameStats, (history.frames.lastOrNull()?.missed ?: 0) > 0)
        bars(c, 12f, 56f, 224f, 44f, 60)
        section(c, "UI FPS", 118f, fpsStats)
        plot(c, history.frames.size, 124f, 22f, 0.0, hz.toDouble(), { history.frames[it].time }) { history.frames[it].fps.toDouble() }
        section(c, "MEMORY · PSS", 164f, memoryStats)
        val low = history.memory.minOrNull() ?: 0.0
        val range = maxOf(1.0, (history.memory.maxOrNull() ?: low) - low)
        plot(c, history.memory.size, 170f, 34f, low, range, { history.times[it] }) { history.memory[it] }
        markers(c)
        text(c, memory, 236f, 241f, 12f, true, Color.WHITE, true)
        text(c, change, 12f, 241f, 11f, true, blue)
        if (footer.isNotEmpty()) {
            paint.color = grid
            c.drawRect(12f, 253f, 236f, 254f, paint)
            footer.forEachIndexed { i, line -> text(c, line, 12f, 271f + i * 16, 10f, false, secondary) }
        }
    }

    private fun text(c: Canvas, value: String, x: Float, y: Float, size: Float, heavy: Boolean = false,
                     color: Int = Color.WHITE, right: Boolean = false) {
        paint.textSize = size
        paint.typeface = if (heavy) bold else Typeface.DEFAULT
        paint.color = color
        paint.textAlign = if (right) Paint.Align.RIGHT else Paint.Align.LEFT
        c.drawText(value, x, y, paint)
    }

    private fun section(c: Canvas, name: String, y: Float, info: String, late: Boolean = false) {
        text(c, name, 12f, y, 9f, true, secondary)
        text(c, info, 236f, y, 10f, false, if (late) accent else secondary, true)
    }

    private fun bars(c: Canvas, x: Float, y: Float, w: Float, h: Float, slots: Int) {
        val bottom = y + h
        paint.color = grid
        if (slots > 16) for (n in 1..2) {
            val at = bottom - h * n / 2.5f
            c.drawRect(x, at, x + w, at + .6f, paint)
        }
        val step = w / slots
        val frames = history.frames
        for (i in maxOf(0, frames.size - slots) until frames.size) {
            val b = frames[i]
            val left = if (slots == 16) x + (slots - frames.size + i) * step
                else x + axisPosition(b.time, now).toFloat() * (w - step)
            val unit = h / (2.5 * b.budget)
            paint.color = if (b.missed > 0) accent else Color.WHITE
            paint.alpha = 90
            c.drawRect(left, bottom - minOf(h, (b.peak * unit).toFloat()), left + step - 1, bottom, paint)
            paint.alpha = 230
            c.drawRect(left, bottom - minOf(h, (b.median * unit).toFloat()), left + step - 1, bottom, paint)
        }
    }

    private fun position(time: Double) = 12f + 224f * axisPosition(time, now).toFloat()

    private fun markers(c: Canvas) {
        var labelLimit = 236f
        for (mark in history.marks.asReversed()) {
            val x = position(mark.time)
            val color = if (mark.opened) blue else secondary
            paint.color = color
            paint.strokeWidth = 1f
            c.drawLine(x, 56f, x, 100f, paint)
            c.drawLine(x, 124f, x, 146f, paint)
            c.drawLine(x, 170f, x, 208f, paint)
            val label = mark.label.let { if (it.length > 28) it.take(27) + "…" else it }
            val width = measure(label, 9f).coerceAtMost(224f)
            val left = (x - width / 2).coerceIn(12f, 236f - width)
            if (left + width <= labelLimit) {
                text(c, label, left, 218f, 9f, true, color)
                labelLimit = left - 5
            }
        }
        if (history.marks.isEmpty()) {
            text(c, "−30 s", 12f, 218f, 9f, false, secondary)
            text(c, "now", 236f, 218f, 9f, false, secondary, true)
        }
    }

    private inline fun plot(c: Canvas, count: Int, y: Float, h: Float, low: Double, span: Double,
                            time: (Int) -> Double, value: (Int) -> Double) {
        paint.color = grid
        c.drawRect(12f, y + h, 236f, y + h + .6f, paint)
        paint.color = Color.WHITE
        paint.strokeWidth = 1.4f
        var lastX = 0f
        var lastY = 0f
        for (i in 0 until count) {
            val px = position(time(i))
            val py = y + h * (1f - ((value(i) - low) / span).toFloat().coerceIn(0f, 1f))
            if (i > 0) c.drawLine(lastX, lastY, px, py, paint)
            lastX = px
            lastY = py
        }
    }
}
