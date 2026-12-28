import Foundation

enum VideoInput {
  enum Failure: Error { case invalidSource, invalidFrame, unavailable }

  #if os(macOS)
  // Check the existing ancestor too, before creating a missing cache under a symlink.
  static func isAppFolder(_ folder: URL) -> Bool {
    var existing = folder
    while !FileManager.default.fileExists(atPath: existing.path) {
      if existing.path == "/" { return false }
      existing.deleteLastPathComponent()
    }
    return existing.resolvingSymlinksInPath().standardizedFileURL.path == existing.standardizedFileURL.path
  }

  private static var folders: [URL] {
    let own = AppDirectories.current
    return [own.documents, own.cache, own.temporary]
  }
  #else
  private static var folders: [URL] { [URL(fileURLWithPath: NSHomeDirectory())] }
  #endif

  static func url(_ raw: String) throws -> URL {
    guard let url = URL(string: raw), url.user == nil, url.password == nil else { throw Failure.invalidSource }
    switch url.scheme?.lowercased() {
    case "https", "http":
      guard let host = url.host, !host.isEmpty else { throw Failure.invalidSource }
      return url
    case "file":
      guard url.host?.isEmpty != false, url.port == nil, url.path.hasPrefix("/"),
            !url.path.contains("\0") else { throw Failure.invalidSource }
      let file = url.resolvingSymlinksInPath().standardizedFileURL
      let allowed = folders.contains { folder in
        #if os(macOS)
        let prefix = folder.standardizedFileURL.path + "/"
        return url.standardizedFileURL.path.hasPrefix(prefix) && file.path.hasPrefix(prefix) && isAppFolder(folder)
        #else
        return file.path.hasPrefix(folder.resolvingSymlinksInPath().standardizedFileURL.path + "/")
        #endif
      }
      guard allowed, (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else {
        throw Failure.invalidSource
      }
      return file
    default: throw Failure.invalidSource
    }
  }

  static func edge(_ requested: Int) -> Int { min(2048, max(1, requested)) }

  static func position(_ seconds: Double, duration: Double) -> Double {
    let time = seconds.isFinite ? max(0, seconds) : 0
    return duration.isFinite && duration > 0 ? min(time, duration) : time
  }
}

final class VideoHandles: @unchecked Sendable {
  private let lock = NSLock()
  private var last = 0

  func next() -> Int {
    lock.withLock {
      last += 1
      return last
    }
  }
}

import AVFoundation
import CryptoKit
import ImageIO
import UniformTypeIdentifiers

enum VideoPoster {
  // No player or audio session is created for a poster.
  static func make(uri: String, seconds: Double, edge: Int) async throws -> VideoThumbnailResult {
    try Task.checkCancellation()
    let url = try VideoInput.url(uri)
    guard seconds.isFinite, seconds >= 0 else { throw VideoInput.Failure.invalidFrame }
    let asset = AVURLAsset(url: url)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    if seconds > 0 {
      generator.requestedTimeToleranceBefore = .zero
      generator.requestedTimeToleranceAfter = .zero
    }
    let size = VideoInput.edge(edge)
    generator.maximumSize = CGSize(width: size, height: size)
    let time = CMTime(seconds: seconds, preferredTimescale: 600)
    let frame = try await withTaskCancellationHandler {
      try Task.checkCancellation()
      return try await generator.image(at: time).image
    } onCancel: {
      generator.cancelAllCGImageGeneration()
    }
    try Task.checkCancellation()
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)
    else { throw VideoInput.Failure.invalidFrame }
    CGImageDestinationAddImage(destination, frame, [kCGImageDestinationLossyCompressionQuality: 0.84] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw VideoInput.Failure.invalidFrame }
    let bytes = data as Data
    let name = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    #if os(macOS)
    let cache = AppDirectories.current.cache
    guard VideoInput.isAppFolder(cache) else {
      throw VideoInput.Failure.invalidSource
    }
    try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
    #else
    let cache = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    #endif
    let file = cache.appendingPathComponent("video-\(name).jpg")
    try Task.checkCancellation()
    try bytes.write(to: file, options: .atomic)
    return VideoThumbnailResult(uri: file.absoluteString, width: frame.width, height: frame.height)
  }
}
