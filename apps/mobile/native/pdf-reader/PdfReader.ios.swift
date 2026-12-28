import Foundation
import PDFKit

struct PdfReaderRequest: Decodable, Sendable {
  let uri: String
  let password: String?
  let initialPage: Double?
  let annotations: Bool?
  let doubleTapZoom: Bool?

  // Only the opening worker touches the document until it hands it to the view.
  enum Result: @unchecked Sendable {
    case ready(PDFDocument, Int, [Int: [(CGRect, URL)]])
    case passwordRequired(incorrect: Bool)
    case error
  }

  func open() -> Result {
    guard let url = URL(string: uri), url.isFileURL, url.host?.isEmpty != false,
          url.user == nil, url.port == nil, url.path.hasPrefix("/"),
          (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
          let document = PDFDocument(url: url) else { return .error }
    if document.isLocked {
      guard let password else { return .passwordRequired(incorrect: false) }
      guard document.unlock(withPassword: password) else { return .passwordRequired(incorrect: true) }
    }
    let count = document.pageCount
    guard count > 0 else { return .error }
    var links: [Int: [(CGRect, URL)]] = [:]
    for index in 0..<count {
      guard !Task.isCancelled, let page = document.page(at: index) else { return .error }
      // Keep hit regions independent of annotation visibility and PDFKit's action handling.
      for annotation in page.annotations {
        if let target = (annotation.action as? PDFActionURL)?.url ?? annotation.url {
          links[index, default: []].append((annotation.bounds, target))
        }
        if annotation.action != nil || annotation.url != nil {
          page.removeAnnotation(annotation)
        }
      }
      page.displaysAnnotations = annotations == true
    }
    let index = Int(min(max(initialPage ?? 0, 0), Double(count - 1)))
    return .ready(document, index, links)
  }
}

#if os(iOS)
import BakeNativeKit
import UIKit

private final class ReaderPDFView: PDFView, PDFViewDelegate {
  // The host owns navigation, including any automatically detected URLs.
  override func perform(_ action: PDFAction) {}
  func pdfViewWillClick(onLink sender: PDFView, with url: URL) {}
}

@MainActor
public final class PdfReaderView: UIView, BakeNativeCustomView, UIGestureRecognizerDelegate {
  public var onCustomEvent: (@MainActor @Sendable (String, String?) -> Void)?
  private var payload: String?
  private var opening: Task<PdfReaderRequest.Result, Never>?
  private var reader: ReaderPDFView?
  private var links: [Int: [(CGRect, URL)]] = [:]
  private var pendingPage: PDFPage?
  private weak var zoomGesture: UITapGestureRecognizer?

  public func applyCustomPayload(_ payload: String) {
    guard payload != self.payload else { return }
    self.payload = payload
    reload()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    reload()
  }

  private func reload() {
    opening?.cancel()
    opening = nil
    pendingPage = nil
    links = [:]
    reader?.document = nil
    reader?.removeFromSuperview()
    reader = nil
    guard window != nil, let payload, !payload.isEmpty else { return }
    guard let request = try? JSONDecoder().decode(PdfReaderRequest.self, from: Data(payload.utf8)) else {
      onCustomEvent?("error", nil)
      return
    }
    let work = Task.detached(priority: .userInitiated) { request.open() }
    opening = work
    Task { [weak self] in
      let result = await work.value
      guard let self, self.opening == work, !work.isCancelled else { return }
      self.opening = nil
      switch result {
      case .error: self.onCustomEvent?("error", nil)
      case .passwordRequired(let incorrect):
        self.onCustomEvent?("passwordRequired", incorrect ? #"{"incorrect":true}"# : #"{"incorrect":false}"#)
      case .ready(let document, let index, let links):
        self.links = links
        self.pendingPage = document.page(at: index)
        self.display(document, doubleTap: request.doubleTapZoom == true)
      }
    }
  }

  private func display(_ document: PDFDocument, doubleTap: Bool) {
    let view = ReaderPDFView(frame: bounds)
    reader = view
    view.delegate = view
    view.displayMode = .singlePageContinuous
    view.displayDirection = .vertical
    view.autoScales = true
    view.document = document
    addSubview(view)
    let tap = UITapGestureRecognizer(target: self, action: #selector(openLink))
    tap.delegate = self
    view.addGestureRecognizer(tap)
    if doubleTap {
      let zoom = UITapGestureRecognizer(target: self, action: #selector(toggleZoom))
      zoom.numberOfTapsRequired = 2
      zoomGesture = zoom
      view.addGestureRecognizer(zoom)
      tap.require(toFail: zoom)
    }
    setNeedsLayout()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    guard let reader, !bounds.isEmpty else { return }
    reader.frame = bounds
    reader.layoutIfNeeded()
    disableDefaultZoom(in: reader)
    if let page = pendingPage {
      pendingPage = nil
      reader.go(to: page)
    }
  }

  private func disableDefaultZoom(in view: UIView) {
    for case let tap as UITapGestureRecognizer in view.gestureRecognizers ?? []
      where tap.numberOfTapsRequired == 2 && tap !== zoomGesture {
      tap.isEnabled = false
    }
    for child in view.subviews { disableDefaultZoom(in: child) }
  }

  @objc private func toggleZoom(_ tap: UITapGestureRecognizer) {
    guard let reader, tap.view === reader else { return }
    let fit = reader.scaleFactorForSizeToFit
    if reader.scaleFactor > fit * 1.01 {
      reader.autoScales = true
    } else {
      reader.autoScales = false
      reader.scaleFactor = min(reader.maxScaleFactor, fit * 2)
    }
  }

  public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                                shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    other is UITapGestureRecognizer && other !== zoomGesture
  }

  @objc private func openLink(_ tap: UITapGestureRecognizer) {
    guard let reader, tap.view === reader, let document = reader.document else { return }
    let point = tap.location(in: reader)
    guard let page = reader.page(for: point, nearest: false),
          let targets = links[document.index(for: page)] else { return }
    let local = reader.convert(point, to: page)
    guard let url = targets.first(where: { $0.0.contains(local) })?.1,
          let data = try? JSONEncoder().encode(["url": url.absoluteString]) else { return }
    onCustomEvent?("linkPress", String(decoding: data, as: UTF8.self))
  }
}
#endif
