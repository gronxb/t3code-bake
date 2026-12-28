import AVFoundation
import MediaPlayer
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class AttachmentAudioTests: XCTestCase {
  private final class Events: @unchecked Sendable {
    private let lock = NSLock()
    private var received: [RemotePlaybackCommand] = []
    func command(_ value: RemotePlaybackCommand) { lock.withLock { received.append(value) } }
    var commands: [RemotePlaybackCommand] { lock.withLock { received } }
    private var updates: [PlaybackUpdate] = []
    func append(_ update: PlaybackUpdate) { lock.withLock { updates.append(update) } }
    var values: [PlaybackUpdate] { lock.withLock { updates } }
  }

  @MainActor private final class Controls {
    var info: [String: Any]?
    var handler: AttachmentNowPlaying.Handler?
    var removals = 0
    lazy var center = AttachmentNowPlaying(publish: { [weak self] in self?.info = $0 }, listen: { [weak self] handler in
      self?.handler = handler
      return { [weak self] in
        self?.handler = nil
        self?.removals += 1
      }
    })
  }

  @MainActor private func drain() async {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
  }

  @MainActor func testRemoteOwnershipAndListenerReplacement() async throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).wav")
    defer { try? FileManager.default.removeItem(at: url) }
    try silence(url)
    let controls = Controls()
    let module = AttachmentAudioModule(center: controls.center)
    let events = Events()
    let remote = module.onRemote { events.command($0) }
    let status = module.onStatus { events.append($0) }
    defer { status.cancel(); remote.cancel(); module.releaseResources() }
    let first = module.load(uri: url.absoluteString, intervalMs: 100)
    let second = module.load(uri: url.absoluteString, intervalMs: 100)
    module.lockScreen(sourceId: first, active: true, metadata: .init(title: "First", artist: "One"))
    await drain()
    let stale = try XCTUnwrap(controls.handler)
    let metadata = LockScreenMetadata(title: "Second", artist: "Two")
    module.lockScreen(sourceId: second, active: true, metadata: metadata)
    module.dispose(sourceId: first)
    await drain()
    XCTAssertEqual(controls.removals, 1)
    XCTAssertEqual(controls.info?[MPMediaItemPropertyTitle] as? String, "Second")
    XCTAssertEqual(controls.info?[MPMediaItemPropertyArtist] as? String, "Two")
    let current = try XCTUnwrap(controls.handler)
    _ = stale(true)
    XCTAssertTrue(current(true))
    XCTAssertTrue(current(false))
    await drain()
    XCTAssertEqual(events.commands, [.init(sourceId: second, playing: true), .init(sourceId: second, playing: false)])
    XCTAssertFalse(events.values.contains { $0.playing })
    _ = current(true)
    let replacement = Events()
    let listener = module.onRemote { replacement.command($0) }
    remote.cancel()
    await drain()
    XCTAssertEqual(events.commands.count, 2)
    XCTAssertTrue(replacement.commands.isEmpty)
    _ = current(nil)
    await drain()
    XCTAssertEqual(replacement.commands, [.init(sourceId: second, playing: true)])
    listener.cancel()
    XCTAssertFalse(current(true))
    module.lockScreen(sourceId: second, active: false, metadata: metadata)
    await drain()
    XCTAssertNil(controls.info)
    XCTAssertNil(controls.handler)
    XCTAssertEqual(controls.removals, 2)
  }

  @MainActor func testNowPlayingProgressFailureAndRelease() async throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).wav")
    defer { try? FileManager.default.removeItem(at: url) }
    try silence(url)
    let controls = Controls()
    let module = AttachmentAudioModule(center: controls.center)
    let events = Events()
    let status = module.onStatus { events.append($0) }
    let remote = module.onRemote { events.command($0) }
    defer { status.cancel(); remote.cancel(); module.releaseResources() }
    let metadata = LockScreenMetadata(title: "Story", artist: "Reader")
    let id = module.load(uri: url.absoluteString, intervalMs: 100)
    module.lockScreen(sourceId: id, active: true, metadata: metadata)
    module.play(sourceId: id, speed: 1.5, revision: 1)
    _ = try await waitFor(events) { $0.playing && $0.position > 0 }
    XCTAssertEqual(controls.info?[MPMediaItemPropertyPlaybackDuration] as? Double, 2)
    XCTAssertEqual(controls.info?[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 1.5)
    let toggle = try XCTUnwrap(controls.handler)
    _ = toggle(nil)
    await drain()
    XCTAssertEqual(events.commands, [.init(sourceId: id, playing: false)])
    module.pause(sourceId: id, revision: 2)
    await drain()
    XCTAssertEqual(controls.info?[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 0)
    XCTAssertGreaterThan(try XCTUnwrap(controls.info?[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double), 0)
    module.play(sourceId: id, speed: 0, revision: 3)
    module.lockScreen(sourceId: id, active: true, metadata: metadata)
    await drain()
    XCTAssertTrue(events.values.last?.failed == true)
    XCTAssertNil(controls.info)
    XCTAssertNil(controls.handler)
    let next = module.load(uri: url.absoluteString, intervalMs: 100)
    module.lockScreen(sourceId: next, active: true, metadata: metadata)
    await drain()
    let handler = try XCTUnwrap(controls.handler)
    _ = handler(true)
    module.releaseResources()
    await drain()
    XCTAssertNil(controls.info)
    XCTAssertNil(controls.handler)
    XCTAssertEqual(events.commands.count, 1)
  }

  private func silence(_ url: URL) throws {
    let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1))
    let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 32000))
    buffer.frameLength = 32000
    let samples = try XCTUnwrap(buffer.floatChannelData)
    samples[0].update(repeating: 0, count: 32000)
    let file = try AVAudioFile(forWriting: url, settings: format.settings)
    try file.write(from: buffer)
  }

  @MainActor private func waitFor(_ events: Events, _ match: (PlaybackUpdate) -> Bool) async throws -> PlaybackUpdate {
    for _ in 0..<500 {
      if let event = events.values.first(where: match) { return event }
      if events.values.last?.failed == true { break }
      try await Task.sleep(nanoseconds: 20_000_000)
    }
    return try XCTUnwrap(events.values.first(where: match), "Last update: \(String(describing: events.values.last))")
  }

  @MainActor func testSeekBeforePreparationPauseResumeAndReplay() async throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).wav")
    defer { try? FileManager.default.removeItem(at: url) }
    try silence(url)
    let module = AttachmentAudioModule()
    let events = Events()
    let subscription = module.onStatus { events.append($0) }
    defer { subscription.cancel(); module.releaseResources() }
    let id = module.load(uri: url.absoluteString, intervalMs: 100)
    module.seek(sourceId: id, seconds: 1.5, revision: 1)
    module.seek(sourceId: id, seconds: 0.25, revision: 2)
    module.rate(sourceId: id, speed: 1.5)
    let seek = try await waitFor(events) { $0.completedSeek == 2 }
    XCTAssertEqual(seek.sourceId, id)
    XCTAssertEqual(seek.duration, 2, accuracy: 0.01)
    XCTAssertEqual(seek.position, 0.25, accuracy: 0.02)
    XCTAssertFalse(events.values.contains { $0.playing })
    module.play(sourceId: id, speed: 1, revision: 3)
    _ = try await waitFor(events) { $0.revision == 3 && $0.playing && $0.position > 0.3 }
    module.pause(sourceId: id, revision: 4)
    let paused = try await waitFor(events) { $0.revision == 4 && !$0.playing }
    XCTAssertFalse(paused.finished)
    module.play(sourceId: id, speed: 1.5, revision: 5)
    _ = try await waitFor(events) { $0.revision == 5 && $0.finished }
    module.play(sourceId: id, speed: 1, revision: 6)
    let replay = try await waitFor(events) { $0.revision == 6 && $0.playing }
    XCTAssertLessThan(replay.position, 0.5)
    XCTAssertFalse(replay.finished)
    XCTAssertFalse(events.values.contains { $0.failed })
    module.dispose(sourceId: id)
  }

  @MainActor func testSubscriptionReplacementAndReleaseDiscardQueuedLoads() async throws {
    let module = AttachmentAudioModule()
    let old = Events()
    let first = module.onStatus { old.append($0) }
    let previous = module.load(uri: "unsupported://first", intervalMs: 100)
    let current = Events()
    let second = module.onStatus { current.append($0) }
    defer { second.cancel(); module.releaseResources() }
    first.cancel()
    let id = module.load(uri: "unsupported://second", intervalMs: 100)
    XCTAssertNotEqual(id, previous)
    let failure = try await waitFor(current) { $0.failed }
    XCTAssertEqual(failure.sourceId, id)
    _ = module.load(uri: "unsupported://after", intervalMs: 100)
    module.releaseResources()
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
    XCTAssertTrue(old.values.isEmpty)
    XCTAssertEqual(current.values.count, 1)
  }
}
