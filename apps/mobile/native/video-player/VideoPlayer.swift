import AVFoundation
#if os(macOS)
import AppKit
#else
import BakeNativeKit
import UIKit
#endif

public final class VideoPlayerModule: VideoPlayerSpec, @unchecked Sendable {
  private static let handles = VideoHandles()
  private let lock = NSLock()
  private var retired = false
  private var listener: (UUID, @Sendable (VideoPlayerEvent) -> Void)?
  private var posters: [UUID: Task<VideoThumbnailResult, Error>] = [:]
  @MainActor private var tracks: [Int: VideoTrack] = [:]

  public init() {}

  #if os(macOS)
  // The GPUI bridge drops its member closures without calling releaseResources.
  deinit {
    let remaining = Array(tracks.values)
    DispatchQueue.main.async { for track in remaining { track.close() } }
  }
  #endif

  public func onEvent(emit: @escaping @Sendable (VideoPlayerEvent) -> Void) -> BakeNativeSubscription {
    let key = UUID()
    lock.withLock { if !retired { listener = (key, emit) } }
    return BakeNativeSubscription { [weak self] in
      guard let self else { return }
      self.lock.withLock { if self.listener?.0 == key { self.listener = nil } }
    }
  }

  public func create() throws -> Int {
    guard !lock.withLock({ retired }) else { throw CancellationError() }
    let id = Self.handles.next()
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.lock.withLock({ self.retired }) else { return }
      let track = VideoTrack(id: id) { [weak self] event in
        guard let self else { return }
        self.lock.withLock { self.listener?.1 }?(event)
      }
      self.tracks[id] = track
      track.publish()
    }
    return id
  }

  @MainActor public func load(playerId: Int, uri: String) async throws {
    guard let track = tracks[playerId] else { throw CancellationError() }
    try await track.load(uri)
  }

  private func command(_ id: Int, _ body: @escaping @MainActor @Sendable (VideoTrack) -> Void) {
    DispatchQueue.main.async { [weak self] in
      if let track = self?.tracks[id] { body(track) }
    }
  }

  public func play(playerId: Int) { command(playerId) { $0.play() } }
  public func pause(playerId: Int) { command(playerId) { $0.pause() } }
  public func clear(playerId: Int) { command(playerId) { $0.clear() } }
  public func seek(playerId: Int, seconds: Double) { command(playerId) { $0.seek(seconds) } }
  public func configure(playerId: Int, options: VideoPlaybackOptions) {
    command(playerId) { $0.configure(options) }
  }
  public func release(playerId: Int) {
    DispatchQueue.main.async { [weak self] in self?.tracks.removeValue(forKey: playerId)?.close() }
  }

  public func thumbnail(uri: String, timeSec: Double, maxEdge: Int) async throws -> VideoThumbnailResult {
    let key = UUID()
    let task = try lock.withLock {
      guard !retired else { throw CancellationError() }
      let work = Task.detached(priority: .utility) {
        try await VideoPoster.make(uri: uri, seconds: timeSec, edge: maxEdge)
      }
      posters[key] = work
      return work
    }
    defer { lock.withLock { posters[key] = nil } }
    return try await withTaskCancellationHandler {
      let result = try await task.value
      try Task.checkCancellation()
      guard !task.isCancelled else { throw CancellationError() }
      return result
    } onCancel: { task.cancel() }
  }

  @MainActor public func releaseResources() {
    let jobs = lock.withLock {
      retired = true
      listener = nil
      return Array(posters.values)
    }
    for job in jobs { job.cancel() }
    for track in tracks.values { track.close() }
    tracks.removeAll()
  }
}

@MainActor
final class VideoTrack {
  static let changed = Notification.Name("B3VideoTrackChanged")
  private static let registry = NSMapTable<NSNumber, VideoTrack>.strongToWeakObjects()
  static func find(_ id: Int) -> VideoTrack? { registry.object(forKey: NSNumber(value: id)) }

  #if os(macOS)
  private var frames: VideoFrames?

  static func subscribe(playerId: Int) -> VideoFrames? {
    guard let track = find(playerId) else { return nil }
    if let frames = track.frames, frames.subscribers > 0 {
      frames.subscribers += 1
      return frames
    }
    let frames = attachFrames(playerId: playerId) {}
    frames?.subscribers = 1
    return frames
  }

  static func attachFrames(playerId: Int, invalidate: @escaping @MainActor () -> Void) -> VideoFrames? {
    guard let track = find(playerId) else { return nil }
    track.frames?.detach()
    let frames = VideoFrames(player: track.player, invalidate: invalidate)
    track.frames = frames
    frames.bind(track.player.currentItem)
    return frames
  }
  #endif

  let player = AVPlayer()
  private let id: Int
  private let emit: (VideoPlayerEvent) -> Void
  private var observations: [NSKeyValueObservation] = []
  private var notifications: [NSObjectProtocol] = []
  private var clock: Any?
  private var pending: CheckedContinuation<Void, Error>?
  private var looping = false
  private var pitch = true
  private var rate: Float = 1
  private var ended = false
  private var pausedByCommand = false
  private var requested = false {
    didSet { if requested != oldValue { emit(.init(playerId: id, kind: .requested, active: requested)) } }
  }
  private var playing = false {
    didSet { if playing != oldValue { emit(.init(playerId: id, kind: .playing, active: playing)) } }
  }

  init(id: Int, emit: @escaping (VideoPlayerEvent) -> Void) {
    self.id = id
    self.emit = emit
    #if os(iOS)
    player.audiovisualBackgroundPlaybackPolicy = .pauses
    #endif
  }

  func publish() {
    Self.registry.setObject(self, forKey: NSNumber(value: id))
    NotificationCenter.default.post(name: Self.changed, object: id)
  }

  func close() {
    #if os(macOS)
    frames?.detach()
    frames = nil
    #endif
    reset()
    Self.registry.removeObject(forKey: NSNumber(value: id))
    NotificationCenter.default.post(name: Self.changed, object: id)
  }

  private func reset() {
    #if os(macOS)
    frames?.bind(nil)
    #endif
    observations.removeAll()
    for token in notifications { NotificationCenter.default.removeObserver(token) }
    notifications.removeAll()
    if let clock { player.removeTimeObserver(clock) }
    clock = nil
    pending?.resume(throwing: CancellationError())
    pending = nil
    player.pause()
    player.currentItem?.cancelPendingSeeks()
    player.currentItem?.asset.cancelLoading()
    player.replaceCurrentItem(with: nil)
    requested = false
    playing = false
    ended = false
    pausedByCommand = false
  }

  func clear() {
    reset()
    emit(.init(playerId: id, kind: .source, currentTime: 0, duration: 0))
    status("idle")
  }

  private func status(_ value: String) {
    emit(.init(playerId: id, kind: .status, status: value))
  }

  func load(_ uri: String) async throws {
    try Task.checkCancellation()
    let start = requested && player.currentItem == nil
    reset()
    let url: URL
    do { url = try VideoInput.url(uri) }
    catch { status("error"); throw error }
    let item = AVPlayerItem(url: url)
    item.audioTimePitchAlgorithm = pitch ? .timeDomain : .varispeed
    emit(.init(playerId: id, kind: .source, uri: uri, currentTime: 0, duration: 0))
    status("loading")
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        pending = continuation
        player.replaceCurrentItem(with: item)
        #if os(macOS)
        frames?.bind(item)
        #endif
        observe(item)
        if start { play() }
      }
    } onCancel: { [weak self, weak item] in
      DispatchQueue.main.async {
        guard let self, let item, self.player.currentItem === item else { return }
        self.clear()
      }
    }
  }

  private func observe(_ item: AVPlayerItem) {
    // Even callbacks already enqueued on the main queue must belong to this item.
    let update: @Sendable (@escaping @MainActor (VideoTrack, AVPlayerItem) -> Void) -> Void = {
      [weak self, weak item] body in
      DispatchQueue.main.async {
        guard let self, let item, self.player.currentItem === item else { return }
        body(self, item)
      }
    }
    observations = [
      item.observe(\.status, options: [.initial, .new]) { _, _ in
        update { track, current in
          switch current.status {
          case .readyToPlay:
            guard let pending = track.pending else { return }
            track.pending = nil
            track.status("readyToPlay")
            track.progress()
            pending.resume()
          case .failed: track.fail()
          default: break
          }
        }
      },
      item.observe(\.presentationSize, options: [.initial, .new]) { _, _ in
        update { track, current in
          let size = current.presentationSize
          guard size.width > 0, size.height > 0, size.width.isFinite, size.height.isFinite else { return }
          track.emit(.init(playerId: track.id, kind: .size, width: Int(size.width), height: Int(size.height)))
        }
      },
      player.observe(\.timeControlStatus, options: [.new]) { _, _ in
        update { track, _ in
          track.playing = track.player.timeControlStatus == .playing
          #if os(macOS)
          track.frames?.updateClock()
          #endif
          if track.playing { track.pausedByCommand = false }
          track.requested = track.player.timeControlStatus != .paused
        }
      }
    ]
    let center = NotificationCenter.default
    #if os(macOS)
    let background = NSApplication.didHideNotification
    #else
    let background = UIApplication.didEnterBackgroundNotification
    #endif
    notifications = [
      center.addObserver(forName: background, object: nil, queue: .main) { _ in
        update { track, _ in track.pause() }
      },
      center.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { _ in
        update { track, _ in track.fail() }
      },
      center.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { _ in
        update { track, _ in track.finish() }
      }
    ]
    clock = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) { _ in
      update { track, _ in track.progress() }
    }
  }

  private func progress() {
    let duration = player.currentItem?.duration.seconds ?? 0
    emit(.init(playerId: id, kind: .progress,
               currentTime: VideoInput.position(player.currentTime().seconds, duration: duration),
               duration: duration.isFinite ? max(0, duration) : 0))
  }

  private func fail() {
    pending?.resume(throwing: VideoInput.Failure.unavailable)
    pending = nil
    reset()
    status("error")
  }

  private func finish() {
    ended = true
    if looping && !pausedByCommand {
      play()
    } else {
      pause()
      emit(.init(playerId: id, kind: .ended))
    }
  }

  func play() {
    #if os(macOS)
    guard NSApp?.isHidden != true else { pause(); return }
    #else
    guard UIApplication.shared.applicationState != .background else { pause(); return }
    #endif
    pausedByCommand = false
    requested = true
    guard player.currentItem != nil else { return }
    if ended { seek(0) }
    player.playImmediately(atRate: rate)
  }

  func pause() {
    pausedByCommand = true
    requested = false
    player.pause()
  }

  func seek(_ seconds: Double) {
    guard seconds.isFinite, let item = player.currentItem else { return }
    ended = false
    let time = VideoInput.position(seconds, duration: item.duration.seconds)
    player.seek(to: CMTime(seconds: time, preferredTimescale: 600),
                toleranceBefore: .zero, toleranceAfter: .zero)
  }

  func configure(_ options: VideoPlaybackOptions) {
    if let muted = options.muted { player.isMuted = muted }
    if let value = options.looping { looping = value }
    if let volume = options.volume, volume.isFinite { player.volume = Float(min(1, max(0, volume))) }
    if let speed = options.playbackRate, speed.isFinite, speed > 0 {
      rate = Float(min(4, max(0.25, speed)))
      player.defaultRate = rate
      if player.rate > 0 { player.rate = rate }
    }
    if let value = options.preservesPitch {
      pitch = value
      player.currentItem?.audioTimePitchAlgorithm = pitch ? .timeDomain : .varispeed
    }
  }
}
