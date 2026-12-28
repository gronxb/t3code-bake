#if os(macOS)
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers

public final class PdfPagesModule: PdfPagesSpec, @unchecked Sendable {
  private enum Failure: Error { case invalidFile, invalidPage, unavailable }
  private let folders: AppDirectories
  // PDFKit objects and their output files share one lifetime under this lock.
  private let lock = NSLock()
  private var documents: [Int: Document] = [:]
  private var lastID = 0

  public convenience init() { self.init(folders: .current) }

  init(folders: AppDirectories) { self.folders = folders }

  // Foundation presents /private/var as /var, a system symlink.
  private static func physicalPath(_ url: URL) -> String {
    url.path.hasPrefix("/var/") ? "/private" + url.path : url.path
  }

  private func read(_ uri: String) throws -> PDFDocument {
    guard let url = URL(string: uri), url.isFileURL, url.host?.isEmpty != false,
          url.user == nil, url.password == nil, url.port == nil,
          url.query == nil, url.fragment == nil, url.path.hasPrefix("/"),
          !url.path.contains("\0"), !url.pathComponents.contains(".."),
          [folders.cache, folders.documents, folders.temporary].contains(where: {
            url.path.hasPrefix($0.standardizedFileURL.path + "/")
          }) else { throw Failure.invalidFile }
    // Reject symlinks in any component at open time, including the app directory.
    let fd = Darwin.open(Self.physicalPath(url), O_RDONLY | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW_ANY)
    guard fd >= 0 else { throw Failure.invalidFile }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    var info = stat()
    let limit = 128 * 1024 * 1024
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
          info.st_size > 0, info.st_size <= limit,
          let data = try file.read(upToCount: Int(info.st_size)), data.count == info.st_size,
          let pdf = PDFDocument(data: data) else { throw Failure.invalidFile }
    return pdf
  }

  public func open(uri: String, password: String) async throws -> PdfOpenResult {
    try lock.withLock {
      guard documents.count < 8 else { throw Failure.unavailable }
      let pdf = try read(uri)
      if pdf.isLocked && !pdf.unlock(withPassword: password) {
        return PdfOpenResult(documentId: 0, pages: 0, passwordRequired: true)
      }
      guard pdf.pageCount > 0, pdf.page(at: 0)?.pageRef != nil else { throw Failure.invalidFile }
      let document = try Document(pdf, cache: folders.cache.standardizedFileURL)
      lastID += 1
      documents[lastID] = document
      return PdfOpenResult(documentId: lastID, pages: pdf.pageCount, passwordRequired: false)
    }
  }

  public func close(documentId: Int) {
    lock.withLock { documents[documentId] = nil }
  }

  public func render(documentId: Int, page: Int, maxEdge: Int) async throws -> PdfPageResult {
    try lock.withLock {
      try autoreleasepool {
        try Task.checkCancellation()
        guard let document = documents[documentId], page >= 0, page < document.pdf.pageCount,
              let ref = document.pdf.page(at: page)?.pageRef else { throw Failure.invalidPage }
        let box = ref.getBoxRect(.cropBox)
        let rotated = ref.rotationAngle % 180 != 0
        let size = rotated ? CGSize(width: box.height, height: box.width) : box.size
        guard size.width.isFinite, size.height.isFinite, size.width > 0, size.height > 0 else {
          throw Failure.invalidPage
        }
        let edge = CGFloat(min(2048, max(1, maxEdge)))
        let longest = max(size.width, size.height)
        let width = max(1, Int((size.width / longest * edge).rounded()))
        let height = max(1, Int((size.height / longest * edge).rounded()))
        let rect = CGRect(x: 0, y: 0, width: width, height: height)
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
          throw Failure.unavailable
        }
        context.setFillColor(CGColor.white)
        context.fill(rect)
        // getDrawingTransform fits down but does not enlarge small pages.
        let scale = edge / longest
        guard scale.isFinite else { throw Failure.invalidPage }
        context.scaleBy(x: scale, y: scale)
        let target = CGRect(origin: .zero, size: size)
        context.concatenate(ref.getDrawingTransform(.cropBox, rect: target, rotate: 0, preserveAspectRatio: true))
        context.drawPDFPage(ref)
        let data = NSMutableData()
        guard let image = context.makeImage(),
              let output = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)
        else { throw Failure.unavailable }
        CGImageDestinationAddImage(output, image, nil)
        guard CGImageDestinationFinalize(output) else { throw Failure.unavailable }
        try Task.checkCancellation()
        let url = try document.save(data as Data)
        return PdfPageResult(uri: url.absoluteString, width: width, height: height)
      }
    }
  }

  private final class Document {
    let pdf: PDFDocument
    let folder: URL
    let directory: Int32
    var files: [String] = []

    // Create missing cache components relative to verified parents, never through a link.
    private static func openCache(_ url: URL) throws -> Int32 {
      let flags = O_DIRECTORY | O_NOFOLLOW_ANY | O_CLOEXEC
      let fd = Darwin.open(PdfPagesModule.physicalPath(url), flags)
      if fd >= 0 { return fd }
      guard errno == ENOENT, url.path != "/" else { throw Failure.unavailable }
      let parent = try openCache(url.deletingLastPathComponent())
      defer { Darwin.close(parent) }
      let name = url.lastPathComponent
      guard mkdirat(parent, name, 0o700) == 0 || errno == EEXIST else { throw Failure.unavailable }
      let child = openat(parent, name, flags)
      guard child >= 0 else { throw Failure.unavailable }
      return child
    }

    init(_ pdf: PDFDocument, cache: URL) throws {
      self.pdf = pdf
      let root = try Self.openCache(cache)
      defer { Darwin.close(root) }
      let name = "pdf-pages-" + UUID().uuidString
      folder = cache.appendingPathComponent(name, isDirectory: true)
      guard mkdirat(root, name, 0o700) == 0 else { throw Failure.unavailable }
      directory = openat(root, name, O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
      guard directory >= 0 else {
        unlinkat(root, name, AT_REMOVEDIR)
        throw Failure.unavailable
      }
    }

    private func stillOwnsFolder() -> Bool {
      var opened = stat(), current = stat()
      return fstat(directory, &opened) == 0 && lstat(folder.path, &current) == 0
        && opened.st_dev == current.st_dev && opened.st_ino == current.st_ino
    }

    func save(_ data: Data) throws -> URL {
      guard stillOwnsFolder() else { throw Failure.unavailable }
      let name = UUID().uuidString + ".png"
      let fd = openat(directory, name, O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC, 0o600)
      guard fd >= 0 else { throw Failure.unavailable }
      let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
      do {
        try file.write(contentsOf: data)
        try file.close()
      } catch {
        unlinkat(directory, name, 0)
        throw error
      }
      files.append(name)
      if files.count > 32 { unlinkat(directory, files.removeFirst(), 0) }
      return folder.appendingPathComponent(name)
    }

    deinit {
      for name in files { unlinkat(directory, name, 0) }
      if stillOwnsFolder() { rmdir(folder.path) }
      Darwin.close(directory)
    }
  }
}
#endif
