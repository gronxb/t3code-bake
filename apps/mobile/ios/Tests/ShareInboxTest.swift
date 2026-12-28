// swiftc -parse-as-library ios/App/ShareInbox.swift ios/IncomingShare/ShareLoader.swift ios/Tests/ShareInboxTest.swift -o <output>
import Foundation
import UniformTypeIdentifiers

@main
struct ShareInboxTest {
  static func main() async throws {
    let temp = URL(fileURLWithPath: ProcessInfo.processInfo.environment["TMPDIR"]!, isDirectory: true)
    let root = temp.appendingPathComponent(UUID().uuidString)
    let inbox = ShareInbox(root: root.appendingPathComponent("inbox"))
    let staging = try inbox.begin()
    let original = root.appendingPathComponent("report.pdf")
    let data = Data("original".utf8)
    try data.write(to: original)
    let empty = try inbox.head()
    precondition(empty == nil)

    let text = NSItemProvider(object: "First" as NSString)
    let url = NSItemProvider(object: URL(string: "https://example.org")! as NSURL)
    let pdf = NSItemProvider()
    pdf.suggestedName = "report.pdf"
    pdf.registerFileRepresentation(forTypeIdentifier: UTType.pdf.identifier, fileOptions: [], visibility: .all) { finish in
      finish(original, false, nil)
      return nil
    }
    try await ShareLoader.save([text, url, pdf], to: inbox)
    let first = try inbox.head()!
    precondition(first.payloads.map(\.shareType) == ["text", "url", "file"])
    precondition(first.payloads[0].value == "First")
    precondition(first.payloads[1].value == "https://example.org")
    let file = first.payloads[2]
    let copied = URL(string: file.value)!
    precondition(copied.isFileURL && copied.resolvingSymlinksInPath().path.hasPrefix(inbox.root.resolvingSymlinksInPath().path + "/"))
    precondition(file.originalName == "report.pdf" && file.contentSize == Int64(data.count))
    let contents = try Data(contentsOf: copied)
    precondition(contents == data)
    try inbox.publish(staging, payloads: [SharePayload(shareType: "text", value: "Second")])
    let stale = try inbox.acknowledge("not-the-head")
    let retry = try inbox.head()
    precondition(!stale && retry?.id == first.id && retry?.payloads[2].value == file.value)
    let more = try inbox.acknowledge(first.id)
    let second = try inbox.head()!
    precondition(more && second.payloads.first?.value == "Second")
    precondition(!FileManager.default.fileExists(atPath: copied.path))
    let untouched = try Data(contentsOf: original)
    precondition(untouched == data)
    let duplicate = try inbox.acknowledge(first.id)
    let remaining = try inbox.head()
    precondition(!duplicate && remaining?.id == second.id)
    let last = try inbox.acknowledge(second.id)
    precondition(!last)
    do {
      try await ShareLoader.save([text, NSItemProvider()], to: inbox)
      fatalError("A failed provider published a partial batch")
    } catch ShareFailure.unreadable {}
    do {
      try await ShareLoader.save(Array(repeating: text, count: 9), to: inbox)
      fatalError("Accepted too many items")
    } catch ShareFailure.count {}
    let afterFailure = try inbox.head()
    precondition(afterFailure == nil)
    try await ShareLoader.save(Array(repeating: text, count: 8), to: inbox)
    let full = try inbox.head()
    precondition(full?.payloads.count == 8)
    let media = [UTType.png, .mpeg4Movie, .mp3].map { type in
      let provider = NSItemProvider()
      provider.registerFileRepresentation(forTypeIdentifier: type.identifier, fileOptions: [], visibility: .all) { finish in
        finish(original, false, nil)
        return nil
      }
      return provider
    }
    try await ShareLoader.save(media, to: inbox)
    let advanced = try inbox.acknowledge(full!.id)
    let imported = try inbox.head()!
    precondition(advanced && imported.payloads.map(\.shareType) == ["image", "video", "audio"])
    for item in imported.payloads {
      let bytes = try Data(contentsOf: URL(string: item.value)!)
      precondition(bytes == data)
    }
    let fileURL = NSItemProvider(object: original as NSURL)
    try await ShareLoader.save([fileURL], to: inbox)
    let hasFile = try inbox.acknowledge(imported.id)
    let viaURL = try inbox.head()!.payloads[0]
    precondition(hasFile && viaURL.shareType == "file" && viaURL.value != original.absoluteString)
    let saved = try Data(contentsOf: URL(string: viaURL.value)!)
    precondition(saved == data)
    print("ShareInbox passed")
  }
}
