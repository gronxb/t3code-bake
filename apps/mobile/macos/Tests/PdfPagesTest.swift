// Compile with the generated macOS PdfPages plugin Swift sources and -DBAKE_GPUI.
import AppKit
import PDFKit

@main
struct PdfPagesTest {
  static func main() async throws {
    let fm = FileManager.default
    let temporary = ProcessInfo.processInfo.environment["TMPDIR"] ?? fm.temporaryDirectory.path
    let root = URL(fileURLWithPath: temporary).appendingPathComponent(UUID().uuidString)
    var folders = AppDirectories.current
    folders.documents = root.appendingPathComponent("Documents")
    folders.cache = root.appendingPathComponent("Cache")
    folders.temporary = root.appendingPathComponent("Temp")
    try fm.createDirectory(at: folders.documents, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }

    let stream = NSMutableData()
    var box = CGRect(x: 0, y: 0, width: 200, height: 100)
    let writer = CGContext(consumer: CGDataConsumer(data: stream)!, mediaBox: &box, nil)!
    for color in [CGColor(red: 1, green: 0, blue: 0, alpha: 1), CGColor(red: 0, green: 0, blue: 1, alpha: 1)] {
      writer.beginPDFPage(nil)
      writer.setFillColor(color)
      writer.fill(CGRect(x: 0, y: 0, width: 100, height: 100))
      writer.endPDFPage()
    }
    writer.closePDF()
    let pdf = PDFDocument(data: stream as Data)!
    pdf.page(at: 1)!.rotation = 90
    let source = folders.documents.appendingPathComponent("two pages.pdf")
    let locked = folders.documents.appendingPathComponent("locked.pdf")
    precondition(pdf.write(to: source))
    precondition(pdf.write(to: locked, withOptions: [.userPasswordOption: "reader", .ownerPasswordOption: "owner"]))
    let outside = root.appendingPathComponent("outside.pdf")
    let link = folders.documents.appendingPathComponent("link.pdf")
    try fm.copyItem(at: source, to: outside)
    try fm.createSymbolicLink(at: link, withDestinationURL: outside)
    let bad = folders.documents.appendingPathComponent("bad.pdf")
    try Data("invalid".utf8).write(to: bad)

    let module = PdfPagesModule(folders: folders)
    for uri in [outside.absoluteString, link.absoluteString, bad.absoluteString, folders.documents.absoluteString,
                "https://example.org/test.pdf", "file://remote" + source.path] {
      do {
        _ = try await module.open(uri: uri, password: "")
        fatalError("Accepted invalid source")
      } catch {}
    }
    for password in ["", "wrong"] {
      let result = try await module.open(uri: locked.absoluteString, password: password)
      precondition(result == PdfOpenResult(documentId: 0, pages: 0, passwordRequired: true))
    }
    let a = try await module.open(uri: source.absoluteString, password: "")
    let b = try await module.open(uri: locked.absoluteString, password: "reader")
    precondition(a.documentId > 0 && b.documentId > a.documentId && a.pages == 2 && b.pages == 2)
    precondition(!a.passwordRequired && !b.passwordRequired)
    let first = try await module.render(documentId: a.documentId, page: 0, maxEdge: 4096)
    let last = try await module.render(documentId: b.documentId, page: 1, maxEdge: 200)
    func pixel(_ page: PdfPageResult, _ x: Int, _ y: Int) throws -> NSColor {
      let url = URL(string: page.uri)!
      precondition(url.isFileURL && url.pathExtension == "png" && url.path.hasPrefix(folders.cache.path + "/"))
      let image = NSBitmapImageRep(data: try Data(contentsOf: url))!
      precondition(image.pixelsWide == page.width && image.pixelsHigh == page.height)
      return image.colorAt(x: x, y: y)!.usingColorSpace(.deviceRGB)!
    }
    precondition(first.width == 2048 && first.height == 1024 && last.width == 100 && last.height == 200)
    let red = try pixel(first, 100, 200)
    let blue = try pixel(last, 50, 30)
    let white = try pixel(last, 50, 170)
    precondition(red.redComponent > 0.9 && red.blueComponent < 0.1)
    precondition(blue.blueComponent > 0.9 && blue.redComponent < 0.1)
    precondition(white.redComponent > 0.9 && white.greenComponent > 0.9 && white.blueComponent > 0.9)
    module.close(documentId: a.documentId)
    module.close(documentId: a.documentId)
    for (id, index) in [(a.documentId, 0), (b.documentId, -1), (b.documentId, 2)] {
      do {
        _ = try await module.render(documentId: id, page: index, maxEdge: 100)
        fatalError("Accepted closed document or invalid index")
      } catch {}
    }
    precondition(!fm.fileExists(atPath: URL(string: first.uri)!.path))
    precondition(fm.fileExists(atPath: URL(string: last.uri)!.path))
    for _ in 0..<32 {
      let tiny = try await module.render(documentId: b.documentId, page: 1, maxEdge: 0)
      precondition(tiny.width == 1 && tiny.height == 1)
    }
    let directory = URL(string: last.uri)!.deletingLastPathComponent()
    let files = try fm.contentsOfDirectory(atPath: directory.path)
    precondition(files.count == 32 && !fm.fileExists(atPath: URL(string: last.uri)!.path))
    module.close(documentId: b.documentId)
    precondition(!fm.fileExists(atPath: directory.path))
    precondition(!fm.fileExists(atPath: URL(string: last.uri)!.path) && fm.fileExists(atPath: source.path))
    let redirect = root.appendingPathComponent("redirect")
    try fm.createSymbolicLink(at: redirect, withDestinationURL: root)
    var unsafe = folders
    unsafe.cache = redirect.appendingPathComponent("missing")
    do {
      _ = try await PdfPagesModule(folders: unsafe).open(uri: source.absoluteString, password: "")
      fatalError("Followed a redirected cache")
    } catch {}
    precondition(!fm.fileExists(atPath: root.appendingPathComponent("missing").path))

    let temporaryPDF = folders.temporary.appendingPathComponent("copy.pdf")
    try fm.createDirectory(at: folders.temporary, withIntermediateDirectories: true)
    try fm.copyItem(at: source, to: temporaryPDF)
    func renderAndDrop() async throws -> URL {
      let owner = PdfPagesModule(folders: folders)
      let doc = try await owner.open(uri: temporaryPDF.absoluteString, password: "")
      async let left = owner.render(documentId: doc.documentId, page: 0, maxEdge: 64)
      async let right = owner.render(documentId: doc.documentId, page: 0, maxEdge: 64)
      let (one, two) = try await (left, right)
      precondition(one.uri != two.uri)
      let folder = URL(string: one.uri)!.deletingLastPathComponent()
      let sentinel = folder.appendingPathComponent("unrelated")
      try Data().write(to: sentinel)
      return sentinel
    }
    let sentinel = try await renderAndDrop()
    let remaining = try fm.contentsOfDirectory(atPath: sentinel.deletingLastPathComponent().path)
    precondition(remaining == [sentinel.lastPathComponent])
    print("PdfPages tests passed")
  }
}
