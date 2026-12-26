#if DEBUG
import Foundation

struct FrameBucket {
  let time: Double
  let fps: Int
  let median, peak, p95, budget: Double
  let missed: Int
}

struct MonitorMark {
  let time: Double
  let name: String
  let opened: Bool
  var label: String { (opened ? "Open · " : "Close · ") + name }
}

func axisPosition(_ time: Double, now: Double) -> Double {
  min(1, max(0, 1 - (now - time) / 30))
}

/// UI thread callbacks, independent of commits and GPU presentations.
struct PerfSamples {
  private var last: Double?
  private var start = 0.0
  private var intervals: [Double] = []
  private var missed = 0
  private var initial: Double?
  private(set) var frames: [FrameBucket] = []
  private(set) var memory: [Double] = []
  private(set) var entry: Double?
  private(set) var times: [Double] = []
  private(set) var marks: [MonitorMark] = []
  private var identity: ObjectIdentifier?
  private var name = ""

  mutating func observe(root: ObjectIdentifier?, label: String, now: Double) {
    if root != identity {
      if identity != nil { marks.append(MonitorMark(time: now, name: name, opened: false)) }
      if root != nil { marks.append(MonitorMark(time: now, name: label, opened: true)) }
      entry = root == nil ? nil : memory.last
      identity = root
      name = label
    }
    while let first = marks.first, first.time < now - 30 { marks.removeFirst() }
    while let first = frames.first, first.time < now - 30 { frames.removeFirst() }
    while let first = times.first, first < now - 30 {
      times.removeFirst()
      memory.removeFirst()
    }
  }

  var delta: Double? {
    guard let latest = memory.last, let baseline = entry ?? initial else { return nil }
    return latest - baseline
  }

  mutating func resetClock() {
    last = nil
    intervals.removeAll(keepingCapacity: true)
    missed = 0
  }

  mutating func record(at time: Double, period: Double) -> Bool {
    guard let previous = last else {
      last = time
      start = time
      return true
    }
    guard time > previous, period > 0 else { return false }
    let delta = time - previous
    last = time
    intervals.append(delta * 1000)
    missed += max(0, Int((delta / period).rounded()) - 1)
    let elapsed = time - start
    guard elapsed >= 0.5 else { return false }
    intervals.sort()
    let n = intervals.count
    if frames.count == 60 { frames.removeFirst() }
    frames.append(FrameBucket(
      time: time, fps: Int((Double(n) / elapsed).rounded()),
      median: (intervals[(n - 1) / 2] + intervals[n / 2]) / 2,
      peak: intervals[n - 1], p95: intervals[Int(ceil(Double(n) * 0.95)) - 1],
      budget: period * 1000, missed: missed
    ))
    intervals.removeAll(keepingCapacity: true)
    start = time
    missed = 0
    return true
  }

  mutating func append(memoryMiB: Double, time: Double) {
    guard memoryMiB > 0 else { return }
    if initial == nil { initial = memoryMiB }
    if identity != nil && entry == nil { entry = memoryMiB }
    times.append(time)
    memory.append(memoryMiB)
    if memory.count > 30 {
      times.removeFirst()
      memory.removeFirst()
    }
  }
}
#endif
