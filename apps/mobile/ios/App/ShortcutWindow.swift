import UIKit

/// Each scene owns its own shortcuts, including when the focused field is in a presented controller.
class ShortcutWindow: UIWindow {
  private weak var shortcuts: HardwareShortcutsModule?
  private var held = false
  private var bindings: [UIKeyCommand] = []
  private static let digits: Set<UIKeyboardHIDUsage> = [
    .keyboard1, .keyboard2, .keyboard3, .keyboard4, .keyboard5,
    .keyboard6, .keyboard7, .keyboard8, .keyboard9,
  ]

  func bind(_ module: HardwareShortcutsModule) {
    shortcuts = module
    module.onChange = { [weak self] in self?.updateShortcuts() }
    updateShortcuts()
  }

  private func updateShortcuts() {
    let enabled = shortcuts?.enabled ?? []
    if !enabled.contains("thread.jump.1") { releaseHints() }
    bindings = ShortcutBinding.active(enabled, pad: UIDevice.current.userInterfaceIdiom == .pad)
      .map { binding in
        let input: String
        switch binding.input {
        case "up": input = UIKeyCommand.inputUpArrow
        case "down": input = UIKeyCommand.inputDownArrow
        case "escape": input = UIKeyCommand.inputEscape
        default: input = binding.input
        }
        let flags: UIKeyModifierFlags
        switch binding.chord {
        case .plain: flags = []
        case .command: flags = .command
        case .shiftCommand: flags = [.command, .shift]
        }
        let key = UIKeyCommand(title: binding.title, action: #selector(runShortcut(_:)),
                               input: input, modifierFlags: flags, propertyList: binding.name)
        key.discoverabilityTitle = binding.title
        key.wantsPriorityOverSystemBehavior = true
        return key
      }
    UIMenuSystem.main.setNeedsRebuild()
  }

  override var keyCommands: [UIKeyCommand]? { (super.keyCommands ?? []) + bindings }

  @objc private func runShortcut(_ sender: UIKeyCommand) {
    guard let name = sender.propertyList as? String, shortcuts?.enabled.contains(name) == true else { return }
    shortcuts?.send(name)
  }

  override func sendEvent(_ event: UIEvent) {
    if let presses = event as? UIPressesEvent, UIDevice.current.userInterfaceIdiom == .pad {
      for press in presses.allPresses {
        guard let key = press.key else { continue }
        let command = key.keyCode == .keyboardLeftGUI || key.keyCode == .keyboardRightGUI
        switch press.phase {
        case .began:
          if command && key.modifierFlags.subtracting([.command, .alphaShift, .numericPad]).isEmpty {
            if !held && shortcuts?.enabled.contains("thread.jump.1") == true {
              held = true
              shortcuts?.send("threadJumpHold")
            }
          } else if !Self.digits.contains(key.keyCode) {
            releaseHints()
          }
        case .ended, .cancelled:
          if command { releaseHints() }
        default: break
        }
      }
    }
    super.sendEvent(event)
  }

  func releaseHints() {
    guard held else { return }
    held = false
    shortcuts?.send("threadJumpRelease")
  }
}
