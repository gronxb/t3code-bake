#if DEBUG
import BakeNativeKit
import UIKit

/// The original 248 pt panel, with the Signal Engine's UI callback rate and startup metrics.
@MainActor
struct PerfPanel {
  let samples: PerfSamples
  let now: Double
  let hz: Int
  let metrics: BakeNativeMetrics?
  let expanded: Bool

  private let primary = UIColor(white: 1, alpha: 0.94)
  private let secondary = UIColor(white: 1, alpha: 0.70)
  private let grid = UIColor(white: 1, alpha: 0.16)
  private let accent = UIColor(red: 1, green: 0.62, blue: 0.04, alpha: 1)
  private let blue = UIColor(red: 0.47, green: 0.84, blue: 0.98, alpha: 1)
  private let capsuleFont = UIFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold)

  private var title: String { "\(samples.frames.last.map { String($0.fps) } ?? "—") / \(hz) FPS" }
  private var memory: String { samples.memory.last.map { String(format: "%.1f MiB", $0) } ?? "— MiB" }
  private var delta: String { samples.delta.map { String(format: "%+.1f", $0) } ?? "—" }
  private var change: String {
    "\(delta) MiB since " + (samples.entry == nil ? "monitor start" : "open")
  }
  var capsule: String {
    "\(title) · \(memory)" + (samples.entry != nil && samples.delta != nil ? " (\(delta))" : "")
  }
  var size: CGSize {
    if expanded { return CGSize(width: 248, height: metrics == nil ? 262 : 318) }
    return CGSize(width: ceil((capsule as NSString).size(withAttributes: [.font: capsuleFont]).width) + 78, height: 44)
  }
  private var percentile: String {
    samples.frames.last.map { String(format: "%.1f ms p95", $0.p95) } ?? "Collecting…"
  }
  private var frameStats: String {
    samples.frames.last.map { String(format: "max %.1f ms · ~%d missed", $0.peak, $0.missed) } ?? ""
  }
  private var fpsStats: String {
    samples.frames.map(\.fps).min().map { "min \($0)" } ?? ""
  }
  private var footer: [String] {
    guard let m = metrics else { return [] }
    return [
      String(format: "First commit %.2f · Layout %.2f ms", m.firstCommitMs, m.lastLayoutMs),
      String(format: "Hermes %.1f · Eval %.1f ms", m.hermesCreateMs, m.evalMs),
      "Adopted \(m.adoptedNodes) · New views \(m.viewsCreatedOnAdopt)",
    ]
  }
  var details: String {
    ([percentile, frameStats, "UI FPS \(fpsStats)", "Footprint \(memory)", change] + samples.marks.map(\.label) + footer).joined(separator: "\n")
  }

  func draw(in ctx: CGContext, bounds: CGRect) {
    let scale = min(bounds.width / size.width, bounds.height / size.height)
    ctx.saveGState()
    defer { ctx.restoreGState() }
    ctx.scaleBy(x: scale, y: scale)
    if !expanded { ctx.translateBy(x: 0, y: 10) }
    let rect = CGRect(x: 0, y: 0, width: size.width, height: expanded ? size.height : 24)
    let plate = UIBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 12)
    UIColor(white: 0.07, alpha: 0.90).setFill()
    plate.fill()
    UIColor(white: 1, alpha: 0.10).setStroke()
    plate.stroke()
    guard expanded else {
      text(capsule, 12, 16, 12, .semibold)
      bars(ctx, CGRect(x: size.width - 60, y: 5, width: 48, height: 14), slots: 16)
      return
    }

    text(title, 12, 27, 14, .semibold)
    text(percentile, 236, 27, 11, .semibold, secondary, right: true)
    section("FRAME", 50, frameStats, late: (samples.frames.last?.missed ?? 0) > 0)
    bars(ctx, CGRect(x: 12, y: 56, width: 224, height: 44), slots: 60)
    section("UI FPS", 118, fpsStats)
    plot(ctx, values: samples.frames.map { Double($0.fps) }, times: samples.frames.map(\.time),
         box: CGRect(x: 12, y: 124, width: 224, height: 22), low: 0, span: Double(max(1, hz)))

    let low = samples.memory.min() ?? 0
    let high = samples.memory.max() ?? low
    section("MEMORY", 164, samples.memory.isEmpty ? "" : String(format: "min %.1f · max %.1f", low, high))
    plot(ctx, values: samples.memory, times: samples.times, box: CGRect(x: 12, y: 170, width: 224, height: 34),
         low: low, span: max(1, high - low))
    markers(ctx)
    text(memory, 236, 241, 12, .semibold, primary, right: true)
    text(change, 12, 241, 11, .semibold, blue)
    if metrics != nil {
      ctx.setFillColor(grid.cgColor)
      ctx.fill(CGRect(x: 12, y: 253, width: 224, height: 1))
      for (i, row) in footer.enumerated() { text(row, 12, 271 + CGFloat(i * 16), 10, .regular, secondary) }
    }
  }

  private func text(_ value: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat,
                    _ weight: UIFont.Weight, _ color: UIColor? = nil, right: Bool = false) {
    let font = UIFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
    let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color ?? primary]
    let label = value as NSString
    let left = right ? x - label.size(withAttributes: attrs).width : x
    label.draw(at: CGPoint(x: left, y: y - font.ascender), withAttributes: attrs)
  }

  private func section(_ name: String, _ y: CGFloat, _ info: String, late: Bool = false) {
    text(name, 12, y, 9, .semibold, secondary)
    text(info, 236, y, 10, .regular, late ? accent : secondary, right: true)
  }

  private func bars(_ ctx: CGContext, _ box: CGRect, slots: Int) {
    if slots > 16 {
      ctx.setFillColor(grid.cgColor)
      for n in 1...2 {
        ctx.fill(CGRect(x: box.minX, y: box.maxY - box.height * CGFloat(n) / 2.5, width: box.width, height: 0.6))
      }
    }
    let step = box.width / CGFloat(slots)
    let frames = samples.frames.suffix(slots)
    for (i, sample) in frames.enumerated() {
      let left = slots == 16
        ? box.minX + CGFloat(slots - frames.count + i) * step
        : box.minX + (box.width - step) * axisPosition(sample.time, now: now)
      let color = sample.missed > 0 ? accent : primary
      for (value, opacity) in [(sample.peak, 0.35), (sample.median, 0.90)] {
        let h = min(box.height, box.height * value / (2.5 * sample.budget))
        ctx.setFillColor(color.withAlphaComponent(opacity).cgColor)
        ctx.fill(CGRect(x: left, y: box.maxY - h, width: step - 1, height: h))
      }
    }
  }

  private func markers(_ ctx: CGContext) {
    var limit: CGFloat = 236
    for mark in samples.marks.reversed() {
      let x = 12 + 224 * axisPosition(mark.time, now: now)
      let color = mark.opened ? blue : secondary
      ctx.setStrokeColor(color.cgColor)
      ctx.setLineWidth(1)
      for (top, bottom) in [(56.0, 100.0), (124.0, 146.0), (170.0, 208.0)] {
        ctx.move(to: CGPoint(x: x, y: top))
        ctx.addLine(to: CGPoint(x: x, y: bottom))
      }
      ctx.strokePath()
      let label = mark.label.count > 26 ? String(mark.label.prefix(25)) + "…" : mark.label
      let font = UIFont.monospacedDigitSystemFont(ofSize: 9, weight: .semibold)
      let width = (label as NSString).size(withAttributes: [.font: font]).width
      let left = max(12, min(x - width / 2, 236 - width))
      if left + width <= limit {
        text(label, left, 218, 9, .semibold, color)
        limit = left - 5
      }
    }
    if samples.marks.isEmpty {
      text("−30 s", 12, 218, 9, .regular, secondary)
      text("now", 236, 218, 9, .regular, secondary, right: true)
    }
  }

  private func plot(_ ctx: CGContext, values: [Double], times: [Double], box: CGRect, low: Double, span: Double) {
    ctx.setFillColor(grid.cgColor)
    ctx.fill(CGRect(x: box.minX, y: box.maxY, width: box.width, height: 0.6))
    let path = UIBezierPath()
    for (index, value) in values.enumerated() {
      let x = box.minX + box.width * axisPosition(times[index], now: now)
      let point = CGPoint(x: x, y: box.maxY - box.height * min(1, max(0, (value - low) / span)))
      if index == 0 { path.move(to: point) } else { path.addLine(to: point) }
    }
    primary.setStroke()
    path.lineWidth = 1.4
    path.stroke()
  }
}
#endif
