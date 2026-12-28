#if os(macOS)
import AVFoundation

// One shared output per player. Painting borrows the latest buffer on the main actor.
@MainActor
final class VideoFrames: NSObject, AVPlayerItemOutputPullDelegate {
  private weak var player: AVPlayer?
  private weak var item: AVPlayerItem?
  private var output: AVPlayerItemVideoOutput?
  private var clock: Any?
  private var jump: NSObjectProtocol?
  private var invalidate: (@MainActor () -> Void)?
  private var orientationTask: Task<Void, Never>?
  private(set) var preferredTransform: CGAffineTransform?
  private(set) var latest: CVPixelBuffer?

  private(set) var sequence: UInt64 = 0
  private var pendingUntil: ContinuousClock.Instant?
  var subscribers = 0

  var expectsFrame: Bool {
    guard let item, item.status != .failed else { return false }
    return player?.timeControlStatus != .paused || (pendingUntil.map { .now < $0 } ?? false)
  }

  func unsubscribe() {
    subscribers -= 1
    if subscribers == 0 { detach() }
  }

  init(player: AVPlayer, invalidate: @escaping @MainActor () -> Void) {
    self.player = player
    self.invalidate = invalidate
  }

  func detach() {
    bind(nil)
    player = nil
    invalidate = nil
  }

  func bind(_ next: AVPlayerItem?) {
    orientationTask?.cancel()
    orientationTask = nil
    preferredTransform = nil
    if let jump { NotificationCenter.default.removeObserver(jump) }
    jump = nil
    if let output {
      output.setDelegate(nil, queue: nil)
      item?.remove(output)
    }
    pendingUntil = nil
    output = nil
    item = nil
    updateClock()
    if latest != nil {
      latest = nil
      invalidate?()
    }
    guard player != nil, let next else { return }
    let source = AVPlayerItemVideoOutput(pixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ])
    item = next
    output = source
    orientationTask = Task { [weak self, weak source, asset = next.asset] in
      let track = try? await asset.loadTracks(withMediaType: .video).first
      let transform = try? await track?.load(.preferredTransform)
      guard !Task.isCancelled, let self, let source, self.output === source else { return }
      self.preferredTransform = transform ?? .identity
      if self.latest != nil {
        self.pendingUntil = nil
        self.invalidate?()
      }
    }
    source.setDelegate(self, queue: .main)
    next.add(source)
    jump = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemTimeJumped, object: next, queue: .main
    ) { [weak self, weak source] _ in
      DispatchQueue.main.async {
        guard let self, let source, self.output === source else { return }
        self.refresh(source)
      }
    }
    refresh(source)
    updateClock()
  }

  func updateClock() {
    guard let player, let output, player.timeControlStatus == .playing else {
      if let clock { player?.removeTimeObserver(clock) }
      clock = nil
      return
    }
    guard clock == nil else { return }
    clock = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 60), queue: .main) {
      [weak self, weak output] _ in
      MainActor.assumeIsolated {
        guard let self, let output, self.output === output,
              self.player?.timeControlStatus == .playing else { return }
        self.pull(output)
      }
    }
  }

  nonisolated func outputMediaDataWillChange(_ sender: AVPlayerItemOutput) {
    MainActor.assumeIsolated {
      guard let output, sender === output else { return }
      pull(output)
    }
  }

  private func refresh(_ source: AVPlayerItemVideoOutput) {
    // Allow a bounded redraw window for a paused initial frame or seek.
    pendingUntil = .now + .seconds(1)
    source.requestNotificationOfMediaDataChange(withAdvanceInterval: 0)
    pull(source)
  }

  private func pull(_ source: AVPlayerItemVideoOutput) {
    guard let time = item?.currentTime(), time.isNumeric,
          source.hasNewPixelBuffer(forItemTime: time),
          let buffer = source.copyPixelBuffer(forItemTime: time, itemTimeForDisplay: nil) else { return }
    if preferredTransform != nil { pendingUntil = nil }
    sequence = sequence == .max ? 1 : sequence + 1
    latest = buffer
    invalidate?()
  }
}
#endif
