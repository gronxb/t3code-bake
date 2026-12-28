import Foundation
import UniformTypeIdentifiers

enum ShareFailure: LocalizedError {
  case unavailable, count, unreadable

  var errorDescription: String? {
    switch self {
    case .unavailable: return "B3Code and this extension need the same App Group."
    case .count: return "Share between one and eight items at a time."
    case .unreadable: return "An item could not be read. Try sharing it separately."
    }
  }
}

enum ShareLoader {
  static func save(_ providers: [NSItemProvider], to inbox: ShareInbox) async throws {
    guard (1...ShareInbox.limit).contains(providers.count) else { throw ShareFailure.count }
    let staging = try inbox.begin()
    do {
      var payloads: [SharePayload] = []
      for provider in providers {
        try Task.checkCancellation()
        payloads.append(try await load(provider, into: staging))
      }
      try Task.checkCancellation()
      try inbox.publish(staging, payloads: payloads)
    } catch {
      try? FileManager.default.removeItem(at: staging)
      throw error
    }
  }

  private static func load(_ provider: NSItemProvider, into staging: URL) async throws -> SharePayload {
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    let media = types.first { $0.conforms(to: .image) || $0.conforms(to: .movie) || $0.conforms(to: .audio) }
    if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
      let url = try await loadURL(provider)
      guard url.isFileURL else { throw ShareFailure.unreadable }
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      return try copy(url, name: url.lastPathComponent, type: media ?? UTType(filenameExtension: url.pathExtension) ?? .data, into: staging)
    }
    if media == nil, provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      let url = try await loadURL(provider)
      guard !url.isFileURL else { throw ShareFailure.unreadable }
      return SharePayload(shareType: "url", value: url.absoluteString)
    }
    if media == nil, provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
       (provider.suggestedName as NSString?)?.pathExtension.isEmpty != false {
      let text: String = try await withCheckedThrowingContinuation { continuation in
        provider.loadObject(ofClass: NSString.self) { value, error in
          if let text = value as? String, !text.isEmpty { continuation.resume(returning: text) }
          else { continuation.resume(throwing: error ?? ShareFailure.unreadable) }
        }
      }
      return SharePayload(shareType: "text", value: text)
    }
    guard let type = media ?? types.first(where: { $0.conforms(to: .data) }) else {
      throw ShareFailure.unreadable
    }
    let name = provider.suggestedName
    return try await withCheckedThrowingContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
        // The provider's temporary URL expires when this callback returns.
        continuation.resume(with: Result {
          guard let url else { throw error ?? ShareFailure.unreadable }
          return try copy(url, name: name, type: type, into: staging)
        })
      }
    }
  }

  private static func loadURL(_ provider: NSItemProvider) async throws -> URL {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadObject(ofClass: NSURL.self) { value, error in
        if let url = value as? URL { continuation.resume(returning: url) }
        else { continuation.resume(throwing: error ?? ShareFailure.unreadable) }
      }
    }
  }

  private static func copy(_ url: URL, name: String?, type: UTType, into staging: URL) throws -> SharePayload {
    let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
    guard info.isRegularFile == true, info.isSymbolicLink != true else { throw ShareFailure.unreadable }
    let kind: String
    if type.conforms(to: .image) { kind = "image" }
    else if type.conforms(to: .movie) { kind = "video" }
    else if type.conforms(to: .audio) { kind = "audio" }
    else { kind = "file" }
    let ext = type.preferredFilenameExtension ?? url.pathExtension
    var destination = staging.appendingPathComponent(UUID().uuidString)
    if !ext.isEmpty { destination.appendPathExtension(ext) }
    try FileManager.default.copyItem(at: url, to: destination)
    let size = try destination.resourceValues(forKeys: [.fileSizeKey]).fileSize
    var display = (name as NSString?)?.lastPathComponent ?? url.lastPathComponent
    if (display as NSString).pathExtension.isEmpty && !ext.isEmpty { display += "." + ext }
    return SharePayload(shareType: kind, value: destination.lastPathComponent,
                        mimeType: type.preferredMIMEType, originalName: display, contentSize: size.map(Int64.init))
  }
}
