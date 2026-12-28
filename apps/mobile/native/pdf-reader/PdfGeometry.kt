package bakenative.app.pdfreader

import kotlin.math.roundToInt
import kotlin.math.sqrt

// Keep a single visible page below 8 MiB even with unusual paper sizes.
internal fun pagePixels(width: Int, height: Int, viewport: Int): Pair<Int, Int> {
    require(width > 0 && height > 0 && viewport > 0)
    val scale = minOf(viewport.toDouble() / width, 4096.0 / maxOf(width, height),
        sqrt(2_000_000.0 / width / height))
    return maxOf(1, (width * scale).roundToInt()) to maxOf(1, (height * scale).roundToInt())
}

internal data class PageZoom(val scale: Float = 1f, val x: Float = 0f, val y: Float = 0f) {
    fun move(width: Int, height: Int, factor: Float, fx: Float, fy: Float, dx: Float, dy: Float): PageZoom {
        val next = (scale * factor).coerceIn(1f, 5f)
        fun offset(old: Float, focus: Float, delta: Float, size: Int) =
            (focus + (old - focus) * next / scale + delta).coerceIn(size * (1f - next), 0f)
        return PageZoom(next, offset(x, fx, dx, width), offset(y, fy, dy, height))
    }
    fun coordinate(touch: Float, offset: Float, size: Int, points: Int): Float =
        (touch - offset) * points / size / scale
}
