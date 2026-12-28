import AVFoundation
import XCTest
@testable import BakeNativeAppModules

final class SystemSpeechTests: XCTestCase {
  private final class Events: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [SystemSpeechEvent] = []
    func append(_ event: SystemSpeechEvent) { lock.withLock { storage.append(event) } }
    var values: [SystemSpeechEvent] { lock.withLock { storage } }
  }

  @MainActor private final class Engine: SystemSpeechEngine {
    // The real synthesizer is only the sender argument for simulated delegate callbacks.
    let sender = AVSpeechSynthesizer()
    var utterance: AVSpeechUtterance!
    var callbacks: AVSpeechSynthesizerDelegate!
    var session = true
    var controls: [String] = []

    func start(_ utterance: AVSpeechUtterance, session: Bool, delegate: AVSpeechSynthesizerDelegate) {
      self.utterance = utterance
      self.session = session
      callbacks = delegate
      controls.append("start")
    }

    func pause() { controls.append("pause") }
    func resume() { controls.append("resume") }
    func stop() { controls.append("stop") }
  }

  @MainActor private func drain() async {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
  }

  @MainActor func testUTF16BoundaryPauseResumeAndSingleFinish() async {
    let engine = Engine()
    let module = SystemSpeechModule(engine: { engine })
    let events = Events()
    let subscription = module.onEvent { events.append($0) }
    defer { subscription.cancel(); module.releaseResources() }
    module.speak(text: "🎧 hello", options: .init(utteranceId: "a", rate: 0.75, useApplicationAudioSession: false))
    module.pause()
    module.resume()
    await drain()
    XCTAssertEqual(engine.controls, ["start", "pause", "resume"])
    XCTAssertFalse(engine.session)
    XCTAssertEqual(engine.utterance.rate, 0.75 * AVSpeechUtteranceDefaultSpeechRate, accuracy: 0.001)
    engine.callbacks.speechSynthesizer?(engine.sender, didStart: engine.utterance)
    engine.callbacks.speechSynthesizer?(engine.sender, willSpeakRangeOfSpeechString: NSRange(location: 3, length: 5),
                                       utterance: engine.utterance)
    engine.callbacks.speechSynthesizer?(engine.sender, didFinish: engine.utterance)
    engine.callbacks.speechSynthesizer?(engine.sender, didCancel: engine.utterance)
    module.stop()
    await drain()
    XCTAssertEqual(events.values, [
      .init(utteranceId: "a", kind: .start),
      .init(utteranceId: "a", kind: .boundary, charIndex: 3),
      .init(utteranceId: "a", kind: .done),
    ])
    XCTAssertEqual(engine.controls, ["start", "pause", "resume"])
  }

  @MainActor func testSupersessionRejectsLateCallbacksAndStopIsIdempotent() async {
    let engine = Engine()
    let module = SystemSpeechModule(engine: { engine })
    let events = Events()
    let subscription = module.onEvent { events.append($0) }
    defer { subscription.cancel(); module.releaseResources() }
    module.speak(text: "old", options: .init(utteranceId: "1"))
    await drain()
    let old = engine.callbacks
    let first = engine.utterance!
    module.speak(text: "new", options: .init(utteranceId: "2"))
    old?.speechSynthesizer?(engine.sender, didFinish: first)
    await drain()
    old?.speechSynthesizer?(engine.sender, didStart: first)
    engine.callbacks.speechSynthesizer?(engine.sender, didStart: engine.utterance)
    module.stop()
    module.stop()
    engine.callbacks.speechSynthesizer?(engine.sender, didCancel: engine.utterance)
    await drain()
    XCTAssertEqual(engine.controls, ["start", "stop", "start", "stop"])
    XCTAssertEqual(events.values, [
      .init(utteranceId: "1", kind: .stopped),
      .init(utteranceId: "2", kind: .start),
      .init(utteranceId: "2", kind: .stopped),
    ])
  }

  @MainActor func testCancellationAndReleaseInvalidateQueuedWork() async {
    let engine = Engine()
    let module = SystemSpeechModule(engine: { engine })
    let events = Events()
    let first = module.onEvent { events.append($0) }
    module.speak(text: "first", options: .init(utteranceId: "1"))
    await drain()
    engine.callbacks.speechSynthesizer?(engine.sender, didFinish: engine.utterance)
    first.cancel()
    await drain()
    XCTAssertEqual(engine.controls, ["start", "stop"])
    let second = module.onEvent { events.append($0) }
    module.speak(text: "second", options: .init(utteranceId: "2"))
    await drain()
    module.speak(text: "queued", options: .init(utteranceId: "3"))
    module.releaseResources()
    engine.callbacks.speechSynthesizer?(engine.sender, didCancel: engine.utterance)
    await drain()
    second.cancel()
    XCTAssertTrue(events.values.isEmpty)
    XCTAssertEqual(engine.controls, ["start", "stop", "start", "stop"])
  }

  @MainActor func testReplacementKeepsNewSpeechWhenPreviousListenerCancels() async {
    let engine = Engine()
    let module = SystemSpeechModule(engine: { engine })
    let old = Events()
    let first = module.onEvent { old.append($0) }
    module.speak(text: "before", options: .init(utteranceId: "1"))
    await drain()
    let stale = engine.callbacks
    let previous = engine.utterance!
    let current = Events()
    let second = module.onEvent { current.append($0) }
    defer { second.cancel(); module.releaseResources() }
    module.speak(text: "after", options: .init(utteranceId: "2"))
    first.cancel()
    await drain()
    stale?.speechSynthesizer?(engine.sender, didFinish: previous)
    engine.callbacks.speechSynthesizer?(engine.sender, didCancel: engine.utterance)
    await drain()
    XCTAssertEqual(engine.controls, ["start", "stop", "start"])
    XCTAssertTrue(old.values.isEmpty)
    XCTAssertEqual(current.values, [.init(utteranceId: "2", kind: .stopped)])
  }

  @MainActor func testInvalidRateFailsBeforeStarting() async {
    let engine = Engine()
    let module = SystemSpeechModule(engine: { engine })
    let events = Events()
    let subscription = module.onEvent { events.append($0) }
    defer { subscription.cancel(); module.releaseResources() }
    module.speak(text: "invalid", options: .init(utteranceId: "bad", rate: .nan))
    await drain()
    XCTAssertTrue(engine.controls.isEmpty)
    XCTAssertEqual(events.values.map(\.kind), [.error])
    XCTAssertEqual(events.values.first?.utteranceId, "bad")
    XCTAssertFalse(events.values.first?.error?.isEmpty ?? true)
  }

  func testPlatformRateCurves() {
    let normal = AVSpeechUtteranceDefaultSpeechRate
    XCTAssertEqual(SystemSpeechModule.rate(1.5, scaled: true), 1.5 * normal, accuracy: 0.001)
    XCTAssertEqual(SystemSpeechModule.rate(2.5, scaled: false), 1.5 * normal, accuracy: 0.001)
    XCTAssertEqual(SystemSpeechModule.rate(0.5, scaled: false), 0.5 * normal, accuracy: 0.001)
    XCTAssertEqual(SystemSpeechModule.rate(8, scaled: false), 2 * normal, accuracy: 0.001)
  }
}
