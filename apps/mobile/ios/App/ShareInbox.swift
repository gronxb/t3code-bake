import Foundation
import Darwin

struct SharePayload: Codable {
  let shareType: String
  var value: String
  var mimeType: String?
  var originalName: String?
  var contentSize: Int64?
}

struct ShareBatch: Codable {
  let id: String
  var payloads: [SharePayload]
}

// The extension writes only into a hidden directory. The host sees a whole batch
// at once, with relative filenames that survive container path changes.
struct ShareInbox: Sendable {
  let root: URL
  static let limit = 8

  static func configured() -> ShareInbox? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "IncomingShareGroup") as? String,
          group.hasPrefix("group."),
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return ShareInbox(root: container.appendingPathComponent("IncomingShares", isDirectory: true))
  }

  func begin() throws -> URL {
    let staging = root.appendingPathComponent("." + UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
    return staging
  }

  // Use the directory itself as a cross-process lock. Never hold it while loading providers.
  private func locked<T>(_ body: ([URL]) throws -> T) throws -> T {
    let fm = FileManager.default
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    let fd = open(root.path, O_RDONLY)
    guard fd >= 0 else { throw POSIXError(.EIO) }
    defer { close(fd) }
    guard flock(fd, LOCK_EX) == 0 else { throw POSIXError(.EIO) }
    defer { flock(fd, LOCK_UN) }
    let entries = try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil,
                                             options: .skipsHiddenFiles)
      .filter { $0.pathExtension == "batch" }
      .sorted { $0.lastPathComponent < $1.lastPathComponent }
    return try body(entries)
  }

  func publish(_ staging: URL, payloads: [SharePayload]) throws {
    guard (1...Self.limit).contains(payloads.count) else { throw CocoaError(.fileWriteInvalidFileName) }
    let batch = ShareBatch(id: UUID().uuidString, payloads: payloads)
    try JSONEncoder().encode(batch).write(to: staging.appendingPathComponent("share.json"))
    try locked { entries in
      let previous = entries.last.flatMap { UInt64($0.deletingPathExtension().lastPathComponent) } ?? 0
      let name = String(format: "%020llu.batch", previous + 1)
      try FileManager.default.moveItem(at: staging, to: root.appendingPathComponent(name))
    }
  }

  private func read(_ directory: URL) throws -> ShareBatch {
    let data = try Data(contentsOf: directory.appendingPathComponent("share.json"))
    return try JSONDecoder().decode(ShareBatch.self, from: data)
  }

  func head() throws -> ShareBatch? {
    try locked { entries in
      guard let directory = entries.first else { return nil }
      var batch = try read(directory)
      for i in batch.payloads.indices {
        let item = batch.payloads[i]
        if item.shareType == "url" || item.shareType == "text" { continue }
        guard !item.value.isEmpty, !item.value.contains("/"), !item.value.hasPrefix(".")
        else { throw CocoaError(.fileReadCorruptFile) }
        batch.payloads[i].value = directory.appendingPathComponent(item.value).absoluteString
      }
      return batch
    }
  }

  func acknowledge(_ id: String) throws -> Bool {
    let retired = root.appendingPathComponent(".done-" + UUID().uuidString)
    let more: Bool? = try locked { entries in
      guard let first = entries.first, try read(first).id == id else { return nil }
      try FileManager.default.moveItem(at: first, to: retired)
      return entries.count > 1
    }
    guard let more else { return false }
    // Only the retired, inbox-owned directory. Never follow a payload URI for cleanup.
    try? FileManager.default.removeItem(at: retired)
    return more
  }
}
