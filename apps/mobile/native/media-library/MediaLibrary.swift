#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import UniformTypeIdentifiers
#if os(iOS)
import Photos
#elseif os(macOS)
import AppKit
#endif

private struct MediaSaveError: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

public final class MediaLibraryModule: MediaLibrarySpec, Sendable {
  #if os(macOS)
  typealias ChooseDestination = @MainActor @Sendable (String, UTType) async throws -> URL?
  private let choose: ChooseDestination

  public init() { choose = { name, type in try await Self.destination(name, type) } }
  init(choose: @escaping ChooseDestination) { self.choose = choose }
  #else
  public init() {}
  #endif

  public func save(uri: String, mimeType: String, name: String) async throws -> Bool {
    try Task.checkCancellation()
    let source = BakeFileAddress.url(of: try BakeFileAddress.path(of: uri))
    let info = try source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? 0) > 0,
          FileManager.default.isReadableFile(atPath: source.path) else {
      throw MediaSaveError("Expected a readable local media file")
    }
    guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, name.utf8.count <= 255,
          name != ".", name != "..", !name.contains("/"), !name.contains("\\"), !name.contains(":"),
          name.rangeOfCharacter(from: .controlCharacters) == nil else {
      throw MediaSaveError("Expected a media filename without a path")
    }
    let type = try Self.mediaType(mimeType)
    #if os(iOS)
    try await Self.addToPhotos(source, name: name, type: type)
    #elseif os(macOS)
    let destination = try await choose(name, type)
    try Task.checkCancellation()
    guard let destination else { return false }
    try Self.copy(source, to: destination)
    #endif
    return true
  }

  private static func mediaType(_ mime: String) throws -> UTType {
    let base = mime.prefix { $0 != ";" }.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    switch base {
    case "image/png": return .png
    case "image/jpeg", "image/jpg": return .jpeg
    case "image/gif": return .gif
    case "image/webp": return .webP
    case "image/heic": return .heic
    case "image/heif": return .heif
    case "video/mp4": return .mpeg4Movie
    case "video/quicktime": return .quickTimeMovie
    case "video/x-m4v": return UTType(filenameExtension: "m4v") ?? .mpeg4Movie
    #if os(macOS)
    case "video/3gpp", "video/webm", "video/x-matroska":
      if let type = UTType(mimeType: base) { return type }
    #endif
    default: break
    }
    throw MediaSaveError("Unsupported image or video type")
  }

  #if os(iOS)
  private static func addToPhotos(_ source: URL, name: String, type: UTType) async throws {
    var status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
    if status == .notDetermined {
      status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
    }
    try Task.checkCancellation()
    guard status == .authorized || status == .limited else {
      throw MediaSaveError("Permission to add to Photos was denied")
    }
    try await PHPhotoLibrary.shared().performChanges {
      let options = PHAssetResourceCreationOptions()
      options.originalFilename = name
      options.uniformTypeIdentifier = type.identifier
      options.shouldMoveFile = false
      let request = PHAssetCreationRequest.forAsset()
      request.addResource(with: type.conforms(to: .image) ? .photo : .video, fileURL: source, options: options)
    }
  }
  #elseif os(macOS)
  @MainActor private static func destination(_ name: String, _ type: UTType) async throws -> URL? {
    let panel = NSSavePanel()
    panel.allowedContentTypes = [type]
    panel.nameFieldStringValue = name
    let response = try await withTaskCancellationHandler {
      try Task.checkCancellation()
      return await withCheckedContinuation { continuation in
        panel.begin { continuation.resume(returning: $0) }
      }
    } onCancel: {
      Task { @MainActor in panel.cancel(nil) }
    }
    if response == .cancel { return nil }
    guard response == .OK, let url = panel.url else { throw MediaSaveError("No save destination") }
    return url
  }

  private static func copy(_ source: URL, to destination: URL) throws {
    let files = FileManager.default
    guard destination.isFileURL else { throw MediaSaveError("Expected a local destination") }
    guard files.fileExists(atPath: destination.path) else {
      try files.copyItem(at: source, to: destination)
      return
    }
    // The panel confirmed replacement. Never truncate the source or a hard link to it.
    let keys: Set<URLResourceKey> = [.fileResourceIdentifierKey, .isRegularFileKey]
    let existing = try destination.resourceValues(forKeys: keys)
    guard existing.isRegularFile == true, let target = existing.fileResourceIdentifier,
          let original = try source.resourceValues(forKeys: keys).fileResourceIdentifier,
          !target.isEqual(original) else { throw MediaSaveError("Choose a different destination") }
    let folder = try files.url(for: .itemReplacementDirectory, in: .userDomainMask,
                               appropriateFor: destination, create: true)
    defer { try? files.removeItem(at: folder) }
    let staged = folder.appendingPathComponent("media")
    try files.copyItem(at: source, to: staged)
    try Task.checkCancellation()
    _ = try files.replaceItemAt(destination, withItemAt: staged)
  }
  #endif
}
