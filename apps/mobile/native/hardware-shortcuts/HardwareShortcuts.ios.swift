#if os(iOS)
#if canImport(BakeNativeApple)
import BakeNativeApple
#else
import BakeNativeKit
#endif
import Foundation

public final class HardwareShortcutsModule: HardwareShortcutsSpec, @unchecked Sendable {
  private let lock = NSLock()
  private var listener: (id: UUID, send: @Sendable (String) -> Void)?
  private var commands: Set<String> = []
  @MainActor var onChange: (@MainActor () -> Void)?

  public init() {}

  public func setCommands(commands: [String]) throws {
    let next = Set(commands)
    lock.lock()
    let changed = next != self.commands
    self.commands = next
    lock.unlock()
    if changed { refresh() }
  }

  public func onCommand(emit: @escaping @Sendable (String) -> Void) throws -> BakeNativeSubscription {
    let id = UUID()
    lock.lock()
    listener = (id, emit)
    lock.unlock()
    refresh()
    return BakeNativeSubscription { [weak self] in self?.remove(id) }
  }

  private func remove(_ id: UUID) {
    lock.lock()
    guard listener?.id == id else { lock.unlock(); return }
    listener = nil
    commands = []
    lock.unlock()
    refresh()
  }

  private func refresh() {
    DispatchQueue.main.async { [weak self] in self?.onChange?() }
  }

  var enabled: Set<String> {
    lock.lock()
    defer { lock.unlock() }
    return listener == nil ? [] : commands
  }

  func send(_ name: String) {
    lock.lock()
    let emit = listener?.send
    lock.unlock()
    emit?(name)
  }
}
#endif
