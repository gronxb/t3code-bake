// swiftc native/pdf-reader/PdfReader.ios.swift ios/Tests/PdfReaderTest.swift -o <output>
import Foundation
import PDFKit

@main
struct PdfReaderTest {
  static func main() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let plain = root.appendingPathComponent("two pages.pdf")
    let locked = root.appendingPathComponent("locked.pdf")
    let invalid = root.appendingPathComponent("invalid.pdf")
    try Data("invalid".utf8).write(to: invalid)
    let document = PDFDocument()
    document.insert(PDFPage(), at: 0)
    document.insert(PDFPage(), at: 1)
    let target = URL(string: "https://example.org/test?x=1&y=2")!
    let rect = CGRect(x: 20, y: 30, width: 40, height: 50)
    let link = PDFAnnotation(bounds: rect, forType: .link, withProperties: nil)
    link.action = PDFActionURL(url: target)
    document.page(at: 1)!.addAnnotation(link)
    document.page(at: 1)!.addAnnotation(PDFAnnotation(bounds: rect, forType: .square, withProperties: nil))
    precondition(document.write(to: plain))
    precondition(document.write(to: locked, withOptions: [.userPasswordOption: "reader", .ownerPasswordOption: "owner"]))

    func open(_ uri: String, _ password: String? = nil, page: Double = 0,
              annotations: Bool = false) -> PdfReaderRequest.Result {
      PdfReaderRequest(uri: uri, password: password, initialPage: page,
                       annotations: annotations, doubleTapZoom: nil).open()
    }
    for bad in ["", "https://example.org/file.pdf", "file://remote/path", root.absoluteString,
                invalid.absoluteString, root.appendingPathComponent("missing").absoluteString] {
      guard case .error = open(bad) else { fatalError("Accepted invalid source") }
    }
    guard case .passwordRequired(false) = open(locked.absoluteString),
          case .passwordRequired(true) = open(locked.absoluteString, "wrong"),
          case .passwordRequired(true) = open(locked.absoluteString, ""),
          case .ready(_, 1, _) = open(locked.absoluteString, "reader", page: 99) else {
      fatalError("Password challenge or unlock failed")
    }
    for visible in [false, true] {
      guard case .ready(let pdf, 0, let links) = open(plain.absoluteString, page: -1, annotations: visible),
            let page = pdf.page(at: 1) else { fatalError("Could not load the local document") }
      precondition(page.displaysAnnotations == visible)
      precondition(page.annotations.count == 1 && page.annotations[0].type == "Square")
      precondition(links[0] == nil && links[1]?.count == 1)
      precondition(links[1]?.first?.0 == rect && links[1]?.first?.1 == target)
    }
    print("PdfReader tests passed")
  }
}
