#if DEBUG
import UIKit

/// Only hosts that opt in use this window. Embedded views never install a shake handler.
final class BakePerfWindow: ShortcutWindow {
  private var overlay: PerfOverlay?
  var shakeMenu = false
  var monitorEnabled = false {
    didSet { syncMonitor() }
  }

  func stopMonitor() {
    overlay?.removeFromSuperview()
    if !monitorEnabled { overlay = nil }
  }

  func syncMonitor() {
    guard monitorEnabled, windowScene?.activationState == .foregroundActive else {
      stopMonitor()
      return
    }
    guard overlay?.superview == nil else { return }
    let panel = overlay ?? PerfOverlay()
    overlay = panel
    addSubview(panel)
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let overlay else { return }
    if subviews.last !== overlay { bringSubviewToFront(overlay) }
    overlay.place(in: safeAreaLayoutGuide.layoutFrame)
  }

  override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
    guard motion == .motionShake, shakeMenu, var presenter = rootViewController else {
      super.motionEnded(motion, with: event)
      return
    }
    while let next = presenter.presentedViewController { presenter = next }
    guard !(presenter is UIAlertController), !presenter.isBeingDismissed else { return }
    let menu = UIAlertController(title: "BakeNative Developer Menu", message: nil, preferredStyle: .alert)
    let title = monitorEnabled ? "Hide Perf monitor" : "Show Perf monitor"
    menu.addAction(UIAlertAction(title: title, style: .default) { [weak self] _ in
      self?.monitorEnabled.toggle()
    })
    menu.addAction(UIAlertAction(title: "Cancel", style: .cancel))
    presenter.present(menu, animated: true)
  }
}
#endif
