package com.bakenative.debug

/** Require two distinct acceleration peaks, then ignore the rest of the gesture. */
internal class ShakeDetector {
    private var above = false
    private var first: Long? = null
    private var cooldown = 0L

    fun sample(ms: Long, magnitudeSquared: Float): Boolean {
        if (magnitudeSquared < 14f * 14f) above = false
        if (above || ms < cooldown || magnitudeSquared < 24f * 24f) return false
        above = true
        val previous = first
        if (previous == null || ms - previous > 650) {
            first = ms
            return false
        }
        if (ms - previous < 80) return false
        first = null
        cooldown = ms + 1200
        return true
    }
}
