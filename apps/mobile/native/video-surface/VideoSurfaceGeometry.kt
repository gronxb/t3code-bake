// Pure geometry and time-formatting helpers for Android VideoSurfaceView.
package bakenative.app.videosurface

import kotlin.math.roundToInt

internal data class TextureScale(
    val scaleX: Float,
    val scaleY: Float,
)

/**
 * Computes TextureView post-scale factors (centered at view midpoint) for `contain`, `cover`,
 * or `fill` contentFit modes. Returns identity (1f, 1f) if any dimension is non-positive.
 */
internal fun computeTextureScale(
    viewWidth: Int,
    viewHeight: Int,
    videoWidth: Int,
    videoHeight: Int,
    contentFit: String,
): TextureScale {
    if (viewWidth <= 0 || viewHeight <= 0 || videoWidth <= 0 || videoHeight <= 0) {
        return TextureScale(1f, 1f)
    }
    if (contentFit == "fill") {
        return TextureScale(1f, 1f)
    }
    val viewAspect = viewWidth.toFloat() / viewHeight.toFloat()
    val videoAspect = videoWidth.toFloat() / videoHeight.toFloat()
    if (!viewAspect.isFinite() || !videoAspect.isFinite() || viewAspect <= 0f || videoAspect <= 0f) {
        return TextureScale(1f, 1f)
    }
    return if (contentFit == "cover") {
        if (videoAspect > viewAspect) {
            TextureScale(scaleX = videoAspect / viewAspect, scaleY = 1f)
        } else {
            TextureScale(scaleX = 1f, scaleY = viewAspect / videoAspect)
        }
    } else {
        // Default: "contain"
        if (videoAspect > viewAspect) {
            TextureScale(scaleX = 1f, scaleY = viewAspect / videoAspect)
        } else {
            TextureScale(scaleX = videoAspect / viewAspect, scaleY = 1f)
        }
    }
}

internal fun formatMediaTime(seconds: Double): String {
    if (!seconds.isFinite() || seconds <= 0.0) return "0:00"
    val total = seconds.roundToInt().coerceAtLeast(0)
    val hrs = total / 3600
    val mins = (total % 3600) / 60
    val secs = total % 60
    return if (hrs > 0) {
        "%d:%02d:%02d".format(hrs, mins, secs)
    } else {
        "%d:%02d".format(mins, secs)
    }
}

internal fun progressFromPosition(
    positionSec: Double,
    durationSec: Double,
    maxProgress: Int = 1000,
): Int {
    if (!positionSec.isFinite() || !durationSec.isFinite() || durationSec <= 0.0 || maxProgress <= 0) {
        return 0
    }
    val ratio = (positionSec / durationSec).coerceIn(0.0, 1.0)
    return (ratio * maxProgress).roundToInt().coerceIn(0, maxProgress)
}

internal fun positionFromProgress(
    progress: Int,
    durationSec: Double,
    maxProgress: Int = 1000,
): Double {
    if (!durationSec.isFinite() || durationSec <= 0.0 || maxProgress <= 0) return 0.0
    val ratio = progress.toDouble().coerceIn(0.0, maxProgress.toDouble()) / maxProgress.toDouble()
    return ratio * durationSec
}
