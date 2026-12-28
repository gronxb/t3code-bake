#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation

public final class AttachmentAudioModule: AttachmentAudioSpec, @unchecked Sendable {
  private final class IDs: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0.0
    func next() -> Double {
      lock.lock()
      defer { lock.unlock() }
      value += 1
      return value
    }
  }

  private static let ids = IDs()
  private let lock = NSLock()
  private var subscription: UUID?
  @MainActor private var tracks: [Double: AttachmentTrack] = [:]
  @MainActor private var send: (@Sendable (PlaybackUpdate) -> Void)?

  public init() {}

  private func current() -> UUID? {
    lock.lock()
    defer { lock.unlock() }
    return subscription
  }

  // A queued command cannot revive a player after cancellation or a JS reload.
  private func enqueue(_ action: @escaping @MainActor @Sendable (AttachmentAudioModule) -> Void) {
    guard let id = current() else { return }
    DispatchQueue.main.async { [self] in
      if current() == id { action(self) }
    }
  }

  @MainActor private func clear() {
    send = nil
    for track in tracks.values { track.close() }
    tracks.removeAll()
  }

  @MainActor public func releaseResources() {
    invalidate(nil)
    clear()
  }

  private func invalidate(_ id: UUID?) {
    lock.lock()
    defer { lock.unlock() }
    if id == nil || subscription == id { subscription = nil }
  }

  public func onStatus(emit: @escaping @Sendable (PlaybackUpdate) -> Void) -> BakeNativeSubscription {
    let id = UUID()
    lock.lock()
    subscription = id
    lock.unlock()
    DispatchQueue.main.async { [self] in
      guard current() == id else { return }
      clear()
      send = { [weak self] update in
        if self?.current() == id { emit(update) }
      }
    }
    return BakeNativeSubscription { [weak self] in
      self?.invalidate(id)
      DispatchQueue.main.async { [weak self] in
        guard let self, self.current() == nil else { return }
        self.clear()
      }
    }
  }

  public func load(uri: String, intervalMs: Double) -> Double {
    let source = Self.ids.next()
    enqueue { module in
      guard let emit = module.send else { return }
      let track = AttachmentTrack(source, intervalMs: intervalMs, emit: emit)
      module.tracks[source] = track
      track.open(uri)
    }
    return source
  }

  public func play(sourceId: Double, speed: Double, revision: Double) {
    enqueue { $0.tracks[sourceId]?.play(speed, revision) }
  }

  public func rate(sourceId: Double, speed: Double) {
    enqueue { $0.tracks[sourceId]?.rate(speed) }
  }

  public func pause(sourceId: Double, revision: Double) {
    enqueue { $0.tracks[sourceId]?.pause(revision) }
  }

  public func seek(sourceId: Double, seconds: Double, revision: Double) {
    enqueue { $0.tracks[sourceId]?.seek(seconds, revision) }
  }

  public func dispose(sourceId: Double) {
    enqueue { $0.tracks.removeValue(forKey: sourceId)?.close() }
  }
}
