#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AVFoundation
import Foundation

@MainActor protocol SystemSpeechEngine: AnyObject {
  func start(_ utterance: AVSpeechUtterance, session: Bool, delegate: AVSpeechSynthesizerDelegate)
  func pause()
  func resume()
  func stop()
}

extension AVSpeechSynthesizer: SystemSpeechEngine {
  func start(_ utterance: AVSpeechUtterance, session: Bool, delegate: AVSpeechSynthesizerDelegate) {
    self.delegate = delegate
    #if os(iOS)
    usesApplicationAudioSession = session
    #endif
    speak(utterance)
  }

  func pause() { _ = pauseSpeaking(at: .immediate) }
  func resume() { _ = continueSpeaking() }
  func stop() {
    delegate = nil
    _ = stopSpeaking(at: .immediate)
  }
}

// Each synthesizer speaks one utterance. Its delegate never looks up a newer utterance's ID.
private final class SpeechCallbacks: NSObject, AVSpeechSynthesizerDelegate {
  let send: @Sendable (SystemSpeechEventKind, Int?) -> Void

  init(_ send: @escaping @Sendable (SystemSpeechEventKind, Int?) -> Void) {
    self.send = send
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    send(.start, nil)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString range: NSRange,
                         utterance: AVSpeechUtterance) {
    // AVFoundation's NSRange and JS string offsets both count UTF-16 code units.
    guard range.location >= 0, range.location < utterance.speechString.utf16.count else { return }
    send(.boundary, range.location)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    send(.done, nil)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    send(.stopped, nil)
  }
}

public final class SystemSpeechModule: SystemSpeechSpec, @unchecked Sendable {
  private typealias Emit = @Sendable (SystemSpeechEvent) -> Void
  private let lock = NSLock()
  private var listener: (id: UUID, emit: Emit)?
  private let makeEngine: @MainActor @Sendable () -> SystemSpeechEngine

  @MainActor private struct Speech {
    let subscription: UUID
    let id: String
    let token: UUID
    let engine: SystemSpeechEngine
    let callbacks: SpeechCallbacks
  }
  @MainActor private var active: Speech?

  public init() { makeEngine = { AVSpeechSynthesizer() } }
  init(engine: @escaping @MainActor @Sendable () -> SystemSpeechEngine) { makeEngine = engine }

  public func getVoices() async -> [SystemSpeechVoice] {
    AVSpeechSynthesisVoice.speechVoices().map { voice in
      let quality: String
      switch voice.quality {
      case .premium: quality = "Premium"
      case .enhanced: quality = "Enhanced"
      default: quality = "Default"
      }
      return SystemSpeechVoice(identifier: voice.identifier, name: voice.name,
                               language: voice.language, quality: quality)
    }
  }

  public func onEvent(emit: @escaping @Sendable (SystemSpeechEvent) -> Void) -> BakeNativeSubscription {
    let id = UUID()
    let previous = lock.withLock {
      let old = listener?.id
      listener = (id, emit)
      return old
    }
    if let previous { cancel(previous) }
    return BakeNativeSubscription { [weak self] in
      guard let self else { return }
      self.lock.withLock {
        if self.listener?.id == id { self.listener = nil }
      }
      self.cancel(id)
    }
  }

  private func cancel(_ id: UUID) {
    DispatchQueue.main.async { [self] in
      if active?.subscription == id { stopActive() }
    }
  }

  @MainActor public func releaseResources() {
    lock.withLock { listener = nil }
    stopActive()
  }

  private func enqueue(_ action: @escaping @MainActor @Sendable (UUID) -> Void) {
    guard let id = lock.withLock({ listener?.id }) else { return }
    DispatchQueue.main.async { [self] in
      if lock.withLock({ listener?.id == id }) { action(id) }
    }
  }

  private func deliver(_ event: SystemSpeechEvent, to id: UUID) {
    let emit = lock.withLock { listener?.id == id ? listener?.emit : nil }
    emit?(event)
  }

  @MainActor private func stopActive() {
    guard let speech = active else { return }
    active = nil
    speech.engine.stop()
    deliver(SystemSpeechEvent(utteranceId: speech.id, kind: .stopped), to: speech.subscription)
  }

  public func pause() { enqueue { [self] _ in active?.engine.pause() } }
  public func resume() { enqueue { [self] _ in active?.engine.resume() } }
  public func stop() { enqueue { [self] _ in stopActive() } }

  static func rate(_ speed: Double, scaled: Bool) -> Float {
    let multiplier = scaled || speed <= 1 ? speed : 1 + (min(speed, 4) - 1) / 3
    let rate = Float(multiplier) * AVSpeechUtteranceDefaultSpeechRate
    return min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, rate))
  }

  public func speak(text: String, options: SystemSpeechSpeakOptions) {
    enqueue { [self] subscription in
      stopActive()
      let id = options.utteranceId
      let speed = options.rate ?? 1
      guard !text.isEmpty, speed.isFinite, speed > 0 else {
        deliver(SystemSpeechEvent(utteranceId: id, kind: .error,
          error: "Speech needs text and a positive, finite rate."), to: subscription)
        return
      }
      let utterance = AVSpeechUtterance(string: text)
      utterance.voice = options.voice.flatMap { AVSpeechSynthesisVoice(identifier: $0) }
        ?? options.language.flatMap { AVSpeechSynthesisVoice(language: $0) }
      #if os(iOS)
      utterance.rate = Self.rate(speed, scaled: true)
      #else
      utterance.rate = Self.rate(speed, scaled: false)
      #endif
      let token = UUID()
      let callbacks = SpeechCallbacks { [weak self] kind, index in
        DispatchQueue.main.async {
          guard let self, self.active?.token == token,
                self.lock.withLock({ self.listener?.id == subscription }) else { return }
          if kind == .done || kind == .stopped { self.active = nil }
          self.deliver(SystemSpeechEvent(utteranceId: id, kind: kind, charIndex: index), to: subscription)
        }
      }
      let engine = makeEngine()
      active = Speech(subscription: subscription, id: id, token: token, engine: engine, callbacks: callbacks)
      engine.start(utterance, session: options.useApplicationAudioSession ?? true, delegate: callbacks)
    }
  }
}
