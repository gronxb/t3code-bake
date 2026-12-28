#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AVFoundation
import Foundation
#if os(iOS)
import UIKit
#else
import AppKit
#endif

private struct VoiceFailure: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

@MainActor protocol VoiceRecorder: AnyObject {
  var foreground: Bool { get }
  func permission(_ request: Bool) async -> VoicePermission
  func prepare(_ file: URL, _ format: VoiceFormat,
               interrupted: @escaping @MainActor @Sendable () -> Void) throws -> [VoiceInputDevice]
  func select(_ uid: String) throws
  func record() -> Bool
  func pause()
  func sample() -> (seconds: Double, power: Double)?
  func finish() throws
  func close()
}

@MainActor private final class AppleVoiceRecorder: NSObject, VoiceRecorder, AVAudioRecorderDelegate {
  private var audio: AVAudioRecorder?
  private var observers: [NSObjectProtocol] = []
  private var interrupt: (@MainActor @Sendable () -> Void)?
  #if os(iOS)
  private var restore: (() -> Void)?
  var foreground: Bool { UIApplication.shared.applicationState == .active }
  #else
  var foreground: Bool { NSApplication.shared.isActive }
  #endif

  func permission(_ request: Bool) async -> VoicePermission {
    if request && foreground && AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
      _ = await AVCaptureDevice.requestAccess(for: .audio)
    }
    let status = AVCaptureDevice.authorizationStatus(for: .audio)
    return VoicePermission(granted: status == .authorized, canAskAgain: status == .notDetermined)
  }

  func prepare(_ file: URL, _ format: VoiceFormat,
               interrupted: @escaping @MainActor @Sendable () -> Void) throws -> [VoiceInputDevice] {
    interrupt = interrupted
    let center = NotificationCenter.default
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    let category = session.category, mode = session.mode, options = session.categoryOptions
    let previous = session.preferredInput
    try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
    restore = {
      try? session.setPreferredInput(previous)
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      try? session.setCategory(category, mode: mode, options: options)
    }
    try session.setActive(true)
    let inputs = (session.availableInputs ?? []).map {
      VoiceInputDevice(uid: $0.uid, name: $0.portName, kind: $0.portType.rawValue)
    }
    let resign = UIApplication.willResignActiveNotification
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification,
                                        object: session, queue: .main) { note in
      if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
        MainActor.assumeIsolated { interrupted() }
      }
    })
    #else
    // AVAudioRecorder follows the system input. Do not change the Mac's global device.
    let inputs = [VoiceInputDevice(uid: "default", name: "System default", kind: "default")]
    let resign = NSApplication.willResignActiveNotification
    #endif
    observers.append(center.addObserver(forName: resign, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { interrupted() }
    })
    let recorder = try AVAudioRecorder(url: file, settings: [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: format.sampleRate,
      AVNumberOfChannelsKey: format.channels, AVEncoderBitRateKey: format.bitRate,
    ])
    audio = recorder
    recorder.delegate = self
    recorder.isMeteringEnabled = true
    guard recorder.prepareToRecord() else { throw VoiceFailure("Cannot prepare AAC recording") }
    return inputs
  }

  func select(_ uid: String) throws {
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    guard let input = session.availableInputs?.first(where: { $0.uid == uid }) else {
      throw VoiceFailure("Microphone is unavailable")
    }
    try session.setPreferredInput(input)
    #else
    guard uid == "default" else { throw VoiceFailure("Only the system input is supported") }
    #endif
  }

  func record() -> Bool { audio?.record() == true }
  func pause() { audio?.pause() }
  func sample() -> (seconds: Double, power: Double)? {
    guard let audio, audio.isRecording else { return nil }
    audio.updateMeters()
    return (audio.currentTime, Double(audio.averagePower(forChannel: 0)))
  }

  func finish() throws {
    guard let audio else { throw VoiceFailure("No recording") }
    audio.delegate = nil
    audio.stop()
    self.audio = nil
    let file = try AVAudioFile(forReading: audio.url)
    guard file.length > 0 else { throw VoiceFailure("Empty recording") }
  }

  func close() {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
    interrupt = nil
    audio?.delegate = nil
    audio?.stop()
    audio = nil
    #if os(iOS)
    restore?()
    restore = nil
    #endif
  }

  nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
    // A requested stop detaches the delegate first. Any other stop is terminal.
    Task { @MainActor [weak self] in self?.interrupt?() }
  }

  nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
    Task { @MainActor [weak self] in self?.interrupt?() }
  }
}

private func exportVoice(_ source: URL, to uri: String, cache: URL) throws {
  let path = try BakeFileAddress.path(of: uri)
  let destination = URL(fileURLWithPath: path)
  let parent = destination.deletingLastPathComponent().resolvingSymlinksInPath()
  let root = cache.resolvingSymlinksInPath()
  guard destination.pathExtension.lowercased() == "m4a", !path.hasSuffix("/"),
        parent.pathComponents.starts(with: root.pathComponents) else {
    throw VoiceFailure("Expected a new M4A file in the app cache")
  }
  // Pin the directory and publish the closed file atomically without replacing another file.
  let flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW
  var directory = open(root.path, flags)
  guard directory >= 0 else { throw VoiceFailure("Cannot open cache directory") }
  defer { close(directory) }
  for component in parent.pathComponents.dropFirst(root.pathComponents.count) {
    guard component != "..", !component.hasPrefix(".voice-") else { throw VoiceFailure("Invalid export folder") }
    let next = openat(directory, component, flags)
    guard next >= 0 else { throw VoiceFailure("Cannot open export folder") }
    close(directory)
    directory = next
  }
  guard renameatx_np(AT_FDCWD, source.path, directory, destination.lastPathComponent, UInt32(RENAME_EXCL)) == 0 else {
    throw VoiceFailure("Cannot create new recording in cache")
  }
}

public final class VoiceCaptureModule: VoiceCaptureSpec, @unchecked Sendable {
  private let make: @MainActor @Sendable () -> VoiceRecorder
  private let cache: URL
  private let lock = NSLock()
  private var listener: (UUID, @Sendable (VoiceProgress) -> Void)?
  @MainActor private var active: Capture?
  @MainActor private var released = false

  @MainActor private final class Capture {
    let id: String
    let recorder: VoiceRecorder
    let directory: URL
    var file: URL { directory.appendingPathComponent("voice.m4a") }
    var timer: Timer?
    var duration = 0
    var started = false
    init(id: String, recorder: VoiceRecorder, directory: URL) {
      self.id = id
      self.recorder = recorder
      self.directory = directory
    }

    func close() {
      timer?.invalidate()
      recorder.close()
      try? FileManager.default.removeItem(at: directory)
    }
  }

  public convenience init() {
    #if os(macOS)
    let cache = AppDirectories.current.cache
    #else
    let cache = URL.cachesDirectory
    #endif
    self.init(cache: cache) { AppleVoiceRecorder() }
  }

  init(cache: URL, make: @escaping @MainActor @Sendable () -> VoiceRecorder) {
    self.cache = cache
    self.make = make
  }

  // The desktop plugin can drop its members without calling releaseResources.
  deinit {
    if let active { DispatchQueue.main.async { active.close() } }
  }

  @MainActor public func permission(request: Bool) async -> VoicePermission {
    await make().permission(request && !released)
  }

  @MainActor public func prepare(id: String, format: VoiceFormat) async throws -> [VoiceInputDevice] {
    guard !released, active == nil, !id.isEmpty, (1...2).contains(format.channels),
          (8000...96000).contains(format.sampleRate), (8000...512000).contains(format.bitRate) else {
      throw VoiceFailure("Invalid format or recorder busy")
    }
    let recorder = make()
    guard await recorder.permission(false).granted, !released, active == nil, recorder.foreground else {
      throw VoiceFailure("Foreground microphone access required")
    }
    let directory = cache.appendingPathComponent(".voice-" + UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
    let capture = Capture(id: id, recorder: recorder, directory: directory)
    active = capture
    do {
      return try recorder.prepare(capture.file, format) { [weak self, weak capture] in
        if let capture { self?.fail(capture) }
      }
    } catch {
      clear(capture)
      throw error
    }
  }

  @MainActor private func owned(_ id: String) throws -> Capture {
    guard let active, active.id == id else { throw VoiceFailure("Unknown recording") }
    return active
  }

  @MainActor public func selectInput(id: String, uid: String) async throws {
    let capture = try owned(id)
    guard !capture.started else { throw VoiceFailure("Select input before recording") }
    try capture.recorder.select(uid)
  }

  public func start(id: String) {
    DispatchQueue.main.async { [self] in
      guard let capture = try? owned(id), capture.timer == nil else { return }
      guard capture.recorder.foreground, capture.recorder.record() else { return fail(capture) }
      capture.started = true
      capture.timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self, weak capture] _ in
        MainActor.assumeIsolated {
          if let capture { self?.tick(capture) }
        }
      }
    }
  }

  @MainActor private func tick(_ capture: Capture) {
    guard active === capture, capture.timer != nil else { return }
    guard capture.recorder.foreground, let sample = capture.recorder.sample() else { return fail(capture) }
    guard sample.seconds.isFinite, sample.seconds >= 0, sample.seconds < Double(Int.max) / 1000,
          sample.power.isFinite else { return fail(capture) }
    capture.duration = Int(sample.seconds * 1000)
    emit(VoiceProgress(id: capture.id, durationMillis: capture.duration, metering: sample.power))
  }

  public func pause(id: String) {
    DispatchQueue.main.async { [self] in
      guard let capture = try? owned(id), capture.timer != nil else { return }
      tick(capture)
      guard active === capture else { return }
      capture.timer?.invalidate()
      capture.timer = nil
      capture.recorder.pause()
    }
  }

  @MainActor public func finish(id: String, uri: String) async throws {
    let capture = try owned(id)
    defer { clear(capture) }
    guard capture.started, capture.recorder.foreground else { throw VoiceFailure("No foreground recording") }
    if capture.timer != nil && capture.recorder.sample() == nil {
      throw VoiceFailure("Recording interrupted")
    }
    try capture.recorder.finish()
    try exportVoice(capture.file, to: uri, cache: cache)
  }

  public func discard(id: String) {
    DispatchQueue.main.async { [self] in
      if let capture = try? owned(id) { clear(capture) }
    }
  }

  @MainActor private func clear(_ capture: Capture) {
    guard active === capture else { return }
    active = nil
    capture.close()
  }

  @MainActor private func fail(_ capture: Capture) {
    guard active === capture else { return }
    clear(capture)
    emit(VoiceProgress(id: capture.id, durationMillis: capture.duration, error: "Recording interrupted"))
  }

  @MainActor public func releaseResources() {
    released = true
    lock.withLock { listener = nil }
    if let active { clear(active) }
  }

  private func emit(_ value: VoiceProgress) {
    let send = lock.withLock { listener?.1 }
    send?(value)
  }

  public func onProgress(emit: @escaping @Sendable (VoiceProgress) -> Void) -> BakeNativeSubscription {
    let key = UUID()
    lock.withLock { listener = (key, emit) }
    return BakeNativeSubscription { [weak self] in
      guard let self else { return }
      self.lock.withLock { if self.listener?.0 == key { self.listener = nil } }
    }
  }
}
