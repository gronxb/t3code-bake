import XCTest
@testable import BakeNativeAppModules

final class VoiceCaptureTests: XCTestCase {
  @MainActor private final class Fake: VoiceRecorder {
    var foreground = true
    var granted = true
    var requests: [Bool] = []
    var calls: [String] = []
    var interrupt: (@MainActor @Sendable () -> Void)?
    var failAt = ""
    var file: URL?
    func permission(_ request: Bool) async -> VoicePermission {
      requests.append(request)
      return VoicePermission(granted: granted, canAskAgain: !granted)
    }
    func prepare(_ file: URL, _ format: VoiceFormat,
                 interrupted: @escaping @MainActor @Sendable () -> Void) throws -> [VoiceInputDevice] {
      self.file = file
      interrupt = interrupted
      calls.append("prepare")
      try Data("pending".utf8).write(to: file)
      if failAt == "prepare" { throw CocoaError(.fileWriteUnknown) }
      return [.init(uid: "mic", name: "Injected", kind: "test")]
    }
    func select(_ uid: String) { calls.append(uid) }
    func record() -> Bool { calls.append("record"); return failAt != "record" }
    func pause() { calls.append("pause") }
    func sample() -> (seconds: Double, power: Double)? { (1.25, -13) }
    func finish() throws {
      calls.append("finish")
      if failAt == "finish" { throw CocoaError(.fileWriteUnknown) }
      try Data("closed".utf8).write(to: XCTUnwrap(file))
    }
    func close() { calls.append("close") }
  }

  private final class Events: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [VoiceProgress] = []
    func send(_ value: VoiceProgress) { lock.withLock { values.append(value) } }
    var all: [VoiceProgress] { lock.withLock { values } }
  }

  private let format = VoiceFormat(sampleRate: 44100, channels: 1, bitRate: 96000)
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private var cache: URL { root.appendingPathComponent("cache") }

  override func tearDownWithError() throws {
    if FileManager.default.fileExists(atPath: root.path) { try FileManager.default.removeItem(at: root) }
  }

  @MainActor private func drain() async {
    await withCheckedContinuation { continuation in DispatchQueue.main.async { continuation.resume() } }
  }

  @MainActor private func rejects(_ action: () async throws -> Void) async {
    do { try await action(); XCTFail("Expected rejection") } catch {}
  }

  @MainActor func testPassivePermissionAndDeniedOrBackgroundPrepareNeverRecord() async throws {
    let fake = Fake()
    fake.granted = false
    let app = VoiceCaptureModule(cache: cache) { fake }
    XCTAssertTrue(fake.requests.isEmpty)
    let status = await app.permission(request: false)
    XCTAssertFalse(status.granted)
    await rejects { _ = try await app.prepare(id: "a", format: self.format) }
    _ = await app.permission(request: true)
    fake.granted = true
    fake.foreground = false
    await rejects { _ = try await app.prepare(id: "a", format: self.format) }
    XCTAssertEqual(fake.requests, [false, false, true, false])
    XCTAssertTrue(fake.calls.isEmpty)
    XCTAssertFalse(FileManager.default.fileExists(atPath: root.path))
  }

  @MainActor func testExplicitStartMeterPauseResumeAndExport() async throws {
    let fake = Fake(), events = Events()
    let app = VoiceCaptureModule(cache: cache) { fake }
    let sub = app.onProgress { events.send($0) }
    defer { sub.cancel(); app.releaseResources() }
    let inputs = try await app.prepare(id: "a", format: format)
    XCTAssertEqual(inputs.first?.uid, "mic")
    try await app.selectInput(id: "a", uid: "mic")
    XCTAssertEqual(fake.calls, ["prepare", "mic"])
    let folder = cache.appendingPathComponent("attachments")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    let output = folder.appendingPathComponent("my recording.m4a")
    app.start(id: "a")
    app.start(id: "a")
    app.pause(id: "a")
    await drain()
    XCTAssertEqual(events.all.last, .init(id: "a", durationMillis: 1250, metering: -13))
    await rejects { try await app.selectInput(id: "a", uid: "late") }
    XCTAssertEqual(fake.calls, ["prepare", "mic", "record", "pause"])
    XCTAssertFalse(FileManager.default.fileExists(atPath: output.path))
    app.start(id: "a")
    await drain()
    try await app.finish(id: "a", uri: output.absoluteString)
    XCTAssertEqual(fake.calls.suffix(3), ["record", "finish", "close"])
    XCTAssertEqual(try Data(contentsOf: output), Data("closed".utf8))
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), ["attachments"])
  }

  @MainActor func testOwnershipStaleInterruptionAndRelease() async throws {
    let fake = Fake()
    let app = VoiceCaptureModule(cache: cache) { fake }
    _ = try await app.prepare(id: "a", format: format)
    let stale = try XCTUnwrap(fake.interrupt)
    await rejects { _ = try await app.prepare(id: "b", format: self.format) }
    await rejects { try await app.finish(id: "b", uri: "file:///wrong.m4a") }
    app.start(id: "b")
    app.discard(id: "b")
    await drain()
    XCTAssertEqual(fake.calls, ["prepare"])
    app.discard(id: "a")
    await drain()
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), [])
    _ = try await app.prepare(id: "a", format: format)
    stale()
    app.start(id: "a")
    await drain()
    XCTAssertEqual(fake.calls.last, "record")
    app.releaseResources()
    XCTAssertEqual(fake.calls.last, "close")
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), [])
    await rejects { _ = try await app.prepare(id: "b", format: self.format) }
  }

  @MainActor func testInterruptionAndFailuresRemovePartialData() async throws {
    for failure in ["prepare", "record", "interruption", "finish", "background"] {
      let fake = Fake(), events = Events()
      fake.failAt = failure
      let app = VoiceCaptureModule(cache: cache) { fake }
      let sub = app.onProgress { events.send($0) }
      defer { sub.cancel(); app.releaseResources() }
      if failure == "prepare" {
        await rejects { _ = try await app.prepare(id: "a", format: self.format) }
      } else {
        _ = try await app.prepare(id: "a", format: format)
        if failure == "background" { fake.foreground = false }
        app.start(id: "a")
        await drain()
        if failure == "interruption" { fake.interrupt?(); fake.interrupt?() }
        if failure != "finish" {
          XCTAssertEqual(events.all.filter { $0.error != nil }.map(\.id), ["a"])
        }
        await rejects { try await app.finish(id: "a", uri: self.cache.appendingPathComponent("bad.m4a").absoluteString) }
      }
      XCTAssertEqual(fake.calls.last, "close")
      XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), [])
    }
  }

  @MainActor func testDroppingDesktopModuleDiscardsRecording() async throws {
    let fake = Fake()
    var app: VoiceCaptureModule? = VoiceCaptureModule(cache: cache) { fake }
    _ = try await app?.prepare(id: "a", format: format)
    app?.start(id: "a")
    await drain()
    XCTAssertEqual(fake.calls.last, "record")
    app = nil
    await drain()
    XCTAssertEqual(fake.calls.last, "close")
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), [])
  }

  @MainActor func testNoOverwriteOrCacheEscape() async throws {
    let fm = FileManager.default
    try fm.createDirectory(at: cache, withIntermediateDirectories: true)
    let file = cache.appendingPathComponent("old.m4a")
    try Data([42]).write(to: file)
    try fm.createSymbolicLink(at: cache.appendingPathComponent("link"), withDestinationURL: root)
    for path in ["old.m4a", "../escape.m4a", "link/escape.m4a", "wrong.wav"] {
      let app = VoiceCaptureModule(cache: cache) { Fake() }
      _ = try await app.prepare(id: "a", format: format)
      app.start(id: "a")
      await drain()
      await rejects { try await app.finish(id: "a", uri: self.cache.appendingPathComponent(path).absoluteString) }
      XCTAssertEqual(try fm.contentsOfDirectory(atPath: cache.path).sorted(), ["link", "old.m4a"])
    }
    XCTAssertEqual(try Data(contentsOf: file), Data([42]))
    XCTAssertFalse(fm.fileExists(atPath: root.appendingPathComponent("escape.m4a").path))
  }
}
