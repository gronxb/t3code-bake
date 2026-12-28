import AVFoundation
import Foundation

@MainActor final class AttachmentTrack {
  private let id: Double
  private let interval: Double
  private let emit: @Sendable (PlaybackUpdate) -> Void
  private let player = AVPlayer()
  private let nowPlaying: AttachmentNowPlaying
  private var observers: [NSObjectProtocol] = []
  private var endObserver: NSObjectProtocol?
  private var status: NSKeyValueObservation?
  private var control: NSKeyValueObservation?
  private var timer: DispatchSourceTimer?
  private var deadline: DispatchWorkItem?
  private var revision = 0.0
  private var completed = 0.0
  private var speed: Float = 1
  private(set) var requested = false
  private var finished = false
  private var closed = false
  private var ready = false
  private var generation = 0
  private var pending: (seconds: Double, ticket: Double)?
  #if os(iOS)
  private static var active = Set<Double>()
  #endif

  init(_ id: Double, intervalMs: Double, nowPlaying: AttachmentNowPlaying, emit: @escaping @Sendable (PlaybackUpdate) -> Void) {
    self.id = id
    self.nowPlaying = nowPlaying
    interval = intervalMs.isFinite ? min(5, max(0.1, intervalMs / 1000)) : 0.5
    self.emit = emit
  }

  func open(_ uri: String) {
    guard let url = URL(string: uri), let scheme = url.scheme?.lowercased(),
          scheme == "https" || scheme == "file" else { fail(); return }
    let item = AVPlayerItem(url: url)
    item.audioTimePitchAlgorithm = .timeDomain
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification,
                                        object: item, queue: .main) { [weak self] _ in
      DispatchQueue.main.async { self?.fail() }
    })
    #if os(iOS)
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification,
                                        object: nil, queue: .main) { [weak self] notification in
      guard let value = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            value == AVAudioSession.InterruptionType.began.rawValue else { return }
      DispatchQueue.main.async { self?.interrupt() }
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification,
                                        object: nil, queue: .main) { [weak self] notification in
      guard let value = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            value == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
      DispatchQueue.main.async { self?.interrupt() }
    })
    #endif
    status = item.observe(\.status, options: [.initial, .new]) { [weak self] _, _ in
      DispatchQueue.main.async { self?.refresh() }
    }
    control = player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
      DispatchQueue.main.async { self?.report() }
    }
    armTimeout()
    player.replaceCurrentItem(with: item)
    report()
  }

  private func armTimeout() {
    deadline?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.fail() }
    deadline = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: work)
  }

  private func refresh() {
    guard !closed, let item = player.currentItem else { return }
    if item.status == .failed || player.status == .failed { fail(); return }
    guard !ready, item.status == .readyToPlay else { return }
    ready = true
    deadline?.cancel()
    if pending != nil { startSeek() } else { resumeIfNeeded() }
  }

  func play(_ rate: Double, _ ticket: Double) {
    guard !closed else { return }
    revision = ticket
    speed = Float(rate)
    guard speed.isFinite, speed > 0 else { fail(); return }
    requested = true
    if finished { seek(0, ticket) } else { resumeIfNeeded() }
  }

  func rate(_ value: Double) {
    guard !closed, Float(value).isFinite, Float(value) > 0 else { return }
    speed = Float(value)
    if requested && ready && pending == nil { player.rate = speed }
    report()
  }

  func pause(_ ticket: Double) {
    guard !closed else { return }
    revision = ticket
    stop()
    report()
  }

  private func interrupt() {
    guard !closed, requested else { return }
    stop()
    report(interrupted: true)
  }

  private var duration: Double {
    let value = player.currentItem?.duration.seconds ?? 0
    return value.isFinite ? max(0, value) : 0
  }

  func seek(_ seconds: Double, _ ticket: Double) {
    guard !closed, seconds.isFinite else { return }
    revision = ticket
    finished = false
    generation += 1
    pending = (max(0, seconds), ticket)
    player.pause()
    if ready { startSeek() } else { report() }
  }

  private func startSeek() {
    guard let target = pending else { return }
    let seconds = duration > 0 ? min(target.seconds, duration) : target.seconds
    let serial = generation
    armTimeout()
    player.seek(to: CMTime(seconds: seconds, preferredTimescale: 1000),
                toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] ok in
      DispatchQueue.main.async {
        guard let self, !self.closed, self.generation == serial else { return }
        guard ok else { self.fail(); return }
        self.deadline?.cancel()
        self.pending = nil
        self.completed = target.ticket
        self.resumeIfNeeded()
      }
    }
    report()
  }

  private func resumeIfNeeded() {
    guard requested, ready, pending == nil else { report(); return }
    #if os(iOS)
    do {
      if Self.active.isEmpty {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default)
        try session.setActive(true)
      }
      Self.active.insert(id)
    } catch { fail(); return }
    #endif
    observeEnd()
    player.rate = speed
    if timer == nil {
      let source = DispatchSource.makeTimerSource(queue: .main)
      source.schedule(deadline: .now() + interval, repeating: interval)
      source.setEventHandler { [weak self] in
        guard let self else { return }
        if self.player.status == .failed { self.fail() } else { self.report() }
      }
      timer = source
      source.resume()
    }
    report()
  }

  private func observeEnd() {
    let center = NotificationCenter.default
    if let endObserver { center.removeObserver(endObserver) }
    let serial = generation
    endObserver = center.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification,
                                    object: player.currentItem, queue: .main) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, !self.closed, self.requested, self.generation == serial else { return }
        self.finished = true
        self.stop()
        self.report()
      }
    }
  }

  private func stop() {
    requested = false
    player.pause()
    timer?.cancel()
    timer = nil
    #if os(iOS)
    if Self.active.remove(id) != nil && Self.active.isEmpty {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    #endif
  }

  func lockScreen(active: Bool, metadata: LockScreenMetadata,
                  handle: @escaping @Sendable (UUID, Bool?) -> Bool) {
    guard !closed else { return }
    guard active else { nowPlaying.clear(id); return }
    nowPlaying.claim(id, metadata, handle: handle)
    report()
  }

  private func report(failed: Bool = false, interrupted: Bool = false) {
    guard !closed else { return }
    let time = player.currentTime().seconds
    let playing = requested && pending == nil && player.timeControlStatus == .playing
    let update = PlaybackUpdate(sourceId: id, revision: revision, playing: playing,
      prepared: ready, buffering: requested && !playing, finished: finished, failed: failed,
      interrupted: interrupted, position: time.isFinite ? max(0, time) : 0,
      duration: duration, completedSeek: completed)
    if !failed { nowPlaying.update(update, speed: Double(speed)) }
    emit(update)
  }

  private func fail() {
    guard !closed else { return }
    report(failed: true)
    close()
  }

  func close() {
    guard !closed else { return }
    closed = true
    nowPlaying.clear(id)
    deadline?.cancel()
    status?.invalidate()
    control?.invalidate()
    if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
    stop()
    player.replaceCurrentItem(with: nil)
  }
}
