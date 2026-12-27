import BakeNativeKit
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The system's photo and file pickers for the `ActivityResult` module, which leaves them to the app on iOS.
/// Both run outside the app and hand over only what was chosen, so no permission is asked.
@MainActor
final class SystemPickers: NSObject {
  private weak var root: UIViewController?
  private var photos: CheckedContinuation<[PHPickerResult], Never>?
  private var documents: CheckedContinuation<[URL], Never>?

  init(root: UIViewController) {
    self.root = root
  }

  var handlers: ActivityResultModule.Handlers {
    ActivityResultModule.Handlers(
      pickMedia: { [weak self] options in
        guard let self else { return PickerResult(canceled: true, assets: []) }
        return try await self.pickMedia(options)
      },
      pickDocument: { [weak self] options in
        guard let self else { return DocumentPickerResult(canceled: true, assets: []) }
        return try await self.pickDocument(options)
      }
    )
  }

  private func pickMedia(_ options: MediaPickerOptions?) async throws -> PickerResult {
    var configuration = PHPickerConfiguration()
    switch options?.kind {
    case .images: configuration.filter = .images
    case .videos: configuration.filter = .videos
    default: configuration.filter = .any(of: [.images, .videos])
    }
    // 0 is "no limit".
    configuration.selectionLimit = options?.multiple == true ? options?.selectionLimit ?? 0 : 1
    // A photo that the server cannot read (HEIC) comes as a JPEG.
    configuration.preferredAssetRepresentationMode = .compatible
    let picker = PHPickerViewController(configuration: configuration)
    picker.delegate = self
    picker.presentationController?.delegate = self
    let presenter = try front(photos == nil)
    let results = await withCheckedContinuation { photos = $0; presenter.present(picker, animated: true) }
    var assets: [PickedAsset] = []
    for result in results { assets.append(try await Self.file(of: result.itemProvider)) }
    return PickerResult(canceled: results.isEmpty, assets: assets)
  }

  private func pickDocument(_ options: DocumentPickerOptions?) async throws -> DocumentPickerResult {
    // A copy in the app's temporary folder: the original stays where it is, and nobody else's folder is read.
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
    picker.allowsMultipleSelection = options?.multiple == true
    picker.delegate = self
    picker.presentationController?.delegate = self
    let presenter = try front(documents == nil)
    let urls = await withCheckedContinuation { documents = $0; presenter.present(picker, animated: true) }
    let assets = try urls.map { try ActivityResultModule.document(from: $0, copyToCache: false) }
    return DocumentPickerResult(canceled: urls.isEmpty, assets: assets)
  }

  /// The page in front: a sheet of the app may be open.
  private func front(_ free: Bool) throws -> UIViewController {
    guard free, var top = root, top.viewIfLoaded?.window != nil else {
      throw BakeNativeModuleError(code: "E_UNAVAILABLE", "ActivityResult: the app cannot show a picker now")
    }
    while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
    return top
  }

  private func end(photos results: [PHPickerResult]) {
    photos?.resume(returning: results)
    photos = nil
  }

  private func end(documents urls: [URL]) {
    documents?.resume(returning: urls)
    documents = nil
  }

  /// The system deletes its file when the closure returns, so it is moved to a folder of its own first.
  private static func file(of provider: NSItemProvider) async throws -> PickedAsset {
    let type = [UTType.image, .movie].first { provider.hasItemConformingToTypeIdentifier($0.identifier) } ?? .item
    let url: URL = try await withCheckedThrowingContinuation { done in
      _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { file, error in
        done.resume(with: Result {
          guard let file else {
            throw BakeNativeModuleError(
              code: "E_FAILED", "ActivityResult.pickMedia: \(error?.localizedDescription ?? "the file is not there")")
          }
          let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("picked-\(UUID().uuidString)", isDirectory: true)
          try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
          let own = folder.appendingPathComponent(file.lastPathComponent)
          try FileManager.default.moveItem(at: file, to: own)
          return own
        })
      }
    }
    return ActivityResultModule.asset(from: url)
  }
}

extension SystemPickers: PHPickerViewControllerDelegate {
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    end(photos: results)
  }
}

extension SystemPickers: UIDocumentPickerDelegate {
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    end(documents: urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    end(documents: [])
  }
}

/// A sheet that is swiped away tells neither delegate above.
extension SystemPickers: UIAdaptivePresentationControllerDelegate {
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    end(photos: [])
    end(documents: [])
  }
}
