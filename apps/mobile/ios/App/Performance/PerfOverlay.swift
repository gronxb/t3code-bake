#if DEBUG
import BakeNativeKit
import UIKit

/// A single hit target above the app. No changes to the root view's size or safe area.
final class PerfOverlay: UIControl {
  private var panel: PerfPanel?
  private var displayLink: BakeNativeDisplayLink?
  private var touchStart = CGPoint.zero
  private var dragOrigin = CGPoint.zero
  private var dragging = false
  private var samples = PerfSamples()
  private var nextMemoryRead = 0.0
  private var anchor: CGPoint?
  private var expanded = false

  init() {
    super.init(frame: .zero)
    backgroundColor = .clear
    isOpaque = false
    contentMode = .redraw
    isAccessibilityElement = true
    accessibilityIdentifier = "perf-monitor"
    accessibilityTraits = .button
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    displayLink?.invalidate()
    displayLink = nil
    guard window != nil else { return }
    samples.resetClock()
    nextMemoryRead = 0
    let link = BakeNativeDisplayLink { [weak self] in self?.tick($0) }
    link.add()
    displayLink = link
  }

  private func tick(_ link: CADisplayLink) {
    guard samples.record(at: link.timestamp, period: link.targetTimestamp - link.timestamp) else { return }
    render()
  }

  private func observe(_ root: BakeNativeRootView?, at time: Double) {
    let label = root?.bundleDirectory?.lastPathComponent ?? "App"
    samples.observe(root: root.map(ObjectIdentifier.init), label: label == "Bundle" ? "App" : label, now: time)
    if time >= nextMemoryRead {
      nextMemoryRead = time + 1
      if let memory = processFootprint() { samples.append(memoryMiB: memory, time: time) }
    }
  }

  private func toggle() {
    expanded.toggle()
    render()
  }

  override func accessibilityActivate() -> Bool {
    toggle()
    return true
  }

  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    touchStart = touch.location(in: window)
    dragOrigin = CGPoint(x: frame.minX, y: frame.maxY)
    dragging = false
    return true
  }

  override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    guard let window else { return false }
    let point = touch.location(in: window)
    let dx = point.x - touchStart.x
    let dy = point.y - touchStart.y
    if hypot(dx, dy) > 6 { dragging = true }
    if dragging {
      anchor = CGPoint(x: dragOrigin.x + dx, y: dragOrigin.y + dy)
      place(in: window.safeAreaLayoutGuide.layoutFrame)
    }
    return true
  }

  override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
    if !dragging { toggle() }
  }

  func place(in area: CGRect) {
    guard area.width > 16, area.height > 16 else { return }
    let safe = area.insetBy(dx: 8, dy: 8)
    guard let size = panel?.size else { return }
    let scale = min(1, safe.width / size.width, safe.height / size.height)
    let width = size.width * scale
    let height = size.height * scale
    let position = anchor ?? CGPoint(x: safe.minX, y: safe.maxY)
    frame = CGRect(x: max(safe.minX, min(position.x, safe.maxX - width)),
                   y: max(safe.minY, min(position.y, safe.maxY) - height), width: width, height: height)
  }

  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext() else { return }
    panel?.draw(in: context, bounds: bounds)
  }

  private func render() {
    guard let window else { return }
    let root = window.rootViewController?.viewIfLoaded?.visibleBakeRoot()
    let now = CACurrentMediaTime()
    observe(root, at: now)
    let model = PerfPanel(
      samples: samples, now: now,
      hz: window.windowScene?.screen.maximumFramesPerSecond ?? 60,
      metrics: root?.metrics,
      expanded: expanded
    )
    panel = model
    accessibilityLabel = model.capsule
    accessibilityHint = expanded ? "Collapse Perf monitor" : "Expand Perf monitor"
    accessibilityValue = expanded ? model.details : nil
    place(in: window.safeAreaLayoutGuide.layoutFrame)
    setNeedsDisplay()
  }
}

private extension UIView {
  func visibleBakeRoot() -> BakeNativeRootView? {
    guard !isHidden, alpha > 0 else { return nil }
    if let root = self as? BakeNativeRootView, let window, convert(bounds, to: window).intersects(window.bounds) {
      return root
    }
    for child in subviews.reversed() {
      if let root = child.visibleBakeRoot() { return root }
    }
    return nil
  }
}

func processFootprint() -> Double? {
  var info = task_vm_info_data_t()
  var count = mach_msg_type_number_t(MemoryLayout.size(ofValue: info) / MemoryLayout<integer_t>.stride)
  let status = withUnsafeMutablePointer(to: &info) {
    $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
      task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
    }
  }
  return status == KERN_SUCCESS ? Double(info.phys_footprint) / 1_048_576 : nil
}
#endif
