package com.bakenative.debug

import kotlin.math.ceil
import kotlin.math.roundToInt

/** UI thread display callbacks, independent of commits and GPU presentations. */
internal data class FrameBucket(
    val time: Double,
    val fps: Int,
    val median: Double,
    val peak: Double,
    val p95: Double,
    val missed: Int,
    val budget: Double,
)

internal class PerfSamples(private val buckets: ArrayDeque<FrameBucket> = ArrayDeque()) {
    private var last = -1L
    private var start = 0L
    private val intervals = mutableListOf<Double>()
    private var missed = 0
    val frames: List<FrameBucket> get() = buckets

    fun record(timeNs: Long, hz: Float): Boolean {
        if (last < 0) {
            start = timeNs
            last = timeNs
            return true
        }
        if (timeNs <= last || hz <= 0) return false
        val delta = (timeNs - last) / 1e6
        last = timeNs
        intervals.add(delta)
        val budget = 1000.0 / hz
        missed += ((delta / budget).roundToInt() - 1).coerceAtLeast(0)
        val elapsed = timeNs - start
        if (elapsed < 500_000_000L) return false
        intervals.sort()
        val n = intervals.size
        if (buckets.size == 60) buckets.removeFirst()
        buckets.addLast(FrameBucket(
            timeNs / 1e9, (n * 1e9 / elapsed).roundToInt(),
            (intervals[(n - 1) / 2] + intervals[n / 2]) / 2,
            intervals.last(), intervals[ceil(n * .95).toInt() - 1], missed, budget,
        ))
        intervals.clear()
        start = timeNs
        missed = 0
        return true
    }
}

internal data class MonitorMark(val time: Double, val name: String, val opened: Boolean) {
    val label get() = (if (opened) "Open · " else "Close · ") + name
}

/** Elapsed time on a fixed 30 s axis. A stall must leave a gap instead of shifting the markers. */
internal fun axisPosition(time: Double, now: Double) = (1.0 - (now - time) / 30.0).coerceIn(0.0, 1.0)

/** Observe the frontmost native root, regardless of how the host got there. Never retain a view. */
internal class PerfHistory {
    val frames = ArrayDeque<FrameBucket>()
    val memory = ArrayDeque<Double>()
    val times = ArrayDeque<Double>()
    val marks = ArrayDeque<MonitorMark>()
    private var identity: Int? = null
    private var name = ""
    private var initial: Double? = null
    var expanded = false
    var left: Float? = null
    var bottom: Float? = null
    var entry: Double? = null
        private set
    val delta: Double? get() = memory.lastOrNull()?.let { it - (entry ?: initial ?: return null) }

    fun observe(root: Int?, label: String, now: Double) {
        if (root != identity) {
            if (identity != null) marks.addLast(MonitorMark(now, name, false))
            if (root != null) marks.addLast(MonitorMark(now, label, true))
            entry = if (root == null) null else memory.lastOrNull()
            identity = root
            name = label
        }
        while (marks.isNotEmpty() && marks.first().time < now - 30) marks.removeFirst()
        while (frames.isNotEmpty() && frames.first().time < now - 30) frames.removeFirst()
        while (times.isNotEmpty() && times.first() < now - 30) {
            times.removeFirst()
            memory.removeFirst()
        }
    }

    fun append(memoryMiB: Double, time: Double) {
        if (memoryMiB <= 0) return
        if (initial == null) initial = memoryMiB
        if (identity != null && entry == null) entry = memoryMiB
        if (memory.size == 30) {
            memory.removeFirst()
            times.removeFirst()
        }
        memory.addLast(memoryMiB)
        times.addLast(time)
    }
}
