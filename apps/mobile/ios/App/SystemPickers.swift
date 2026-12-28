import AVFoundation
import BakeNativeKit
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The library and document pickers share only selected files. Camera capture requests access separately.
@MainActor
final class SystemPickers: NSObject {
  private weak var root: UIViewController?
  private var camera: (picker: UIImagePickerController, result: CheckedContinuation<URL?, Error>, quality: CGFloat)?
  private let photos = PickerSelection<PHPickerViewController, PHPickerResult>()
  private let documents = PickerSelection<UIDocumentPickerViewController, URL>()

  init(root: UIViewController) {
    self.root = root
  }

  var handlers: ActivityResultModule.Handlers {
    ActivityResultModule.Handlers(
      pickMedia: { [weak self] options in
        guard let self else { return PickerResult(canceled: true, assets: []) }
        return try await self.pickMedia(options)
      },
      captureMedia: { [weak self] options in
        guard let self else { return PickerResult(canceled: true, assets: []) }
        return try await self.captureMedia(options)
      },
      pickDocument: { [weak self] options in
        guard let self else { return DocumentPickerResult(canceled: true, assets: []) }
        return try await self.pickDocument(options)
      }
    )
  }

  private func captureMedia(_ options: CameraCaptureOptions?) async throws -> PickerResult {
    let video = options?.kind == .video
    let lens: UIImagePickerController.CameraDevice = options?.camera == .front ? .front : .rear
    let mode: UIImagePickerController.CameraCaptureMode = video ? .video : .photo
    let type = video ? UTType.movie.identifier : UTType.image.identifier
    let canceled = PickerResult(canceled: true, assets: [])
    guard UIImagePickerController.isSourceTypeAvailable(.camera),
          UIImagePickerController.isCameraDeviceAvailable(lens),
          UIImagePickerController.availableMediaTypes(for: .camera)?.contains(type) == true,
          UIImagePickerController.availableCaptureModes(for: lens)?.contains(NSNumber(value: mode.rawValue)) == true
    else { throw BakeNativeModuleError(code: "E_UNAVAILABLE", "The requested camera is unavailable") }

    _ = try front(!photos.isActive && !documents.isActive)
    for medium in video ? [AVMediaType.video, .audio] : [.video] {
      if Task.isCancelled { return canceled }
      guard await AVCaptureDevice.requestAccess(for: medium) else {
        throw BakeNativeModuleError(code: "E_UNAVAILABLE", "Camera or microphone access was denied")
      }
    }
    let presenter = try front(!photos.isActive && !documents.isActive)
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.cameraDevice = lens
    picker.mediaTypes = [type]
    picker.cameraCaptureMode = mode
    let quality = options?.quality ?? 0.9
    if video { picker.videoQuality = quality < 0.34 ? .typeLow : quality < 0.67 ? .typeMedium : .typeHigh }
    picker.modalPresentationStyle = .fullScreen
    picker.delegate = self
    picker.presentationController?.delegate = self

    let file: URL? = try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { result in
        guard !Task.isCancelled else { result.resume(returning: nil); return }
        camera = (picker, result, CGFloat(quality))
        presenter.present(picker, animated: true)
        if picker.presentingViewController == nil {
          finishCamera(picker) { _ in throw BakeNativeModuleError(code: "E_FAILED", "Cannot present camera") }
        }
      }
    } onCancel: {
      Task { @MainActor [weak self, weak picker] in
        if let picker { self?.imagePickerControllerDidCancel(picker) }
      }
    }
    guard let file else { return canceled }
    let asset = ActivityResultModule.asset(from: file)
    guard !Task.isCancelled, root != nil, let size = asset.size, size > 0 else {
      try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
      if Task.isCancelled || root == nil { return canceled }
      throw BakeNativeModuleError(code: "E_FAILED", "The camera returned an empty file")
    }
    return PickerResult(canceled: false, assets: [asset])
  }

  private func finishCamera(_ picker: UIImagePickerController, file: (CGFloat) throws -> URL?) {
    guard let pending = camera, pending.picker === picker else { return }
    camera = nil
    picker.delegate = nil
    let result = Result { try file(pending.quality) }
    if picker.presentingViewController != nil { picker.dismiss(animated: true) }
    pending.result.resume(with: result)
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
    let results = try await select(picker, using: photos, free: !documents.isActive) { picker.delegate = nil }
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
    let urls = try await select(picker, using: documents, free: !photos.isActive) { picker.delegate = nil }
    let assets = try urls.map { try ActivityResultModule.document(from: $0, copyToCache: false) }
    return DocumentPickerResult(canceled: urls.isEmpty, assets: assets)
  }

  private func select<Picker: UIViewController, Item>(
    _ picker: Picker, using selection: PickerSelection<Picker, Item>,
    free: @autoclosure () -> Bool, clearDelegate: @escaping () -> Void
  ) async throws -> [Item] {
    try await selection.select(
      picker, unavailable: BakeNativeModuleError(code: "E_UNAVAILABLE", "A picker is already open"),
      present: {
        let presenter = try front(free())
        presenter.present(picker, animated: true)
        guard picker.presentingViewController != nil else {
          throw BakeNativeModuleError(code: "E_FAILED", "Cannot present picker")
        }
      },
      teardown: {
        clearDelegate()
        picker.presentationController?.delegate = nil
        if picker.presentingViewController != nil && !picker.isBeingDismissed { picker.dismiss(animated: true) }
      })
  }

  /// The page in front: a sheet of the app may be open.
  private func front(_ free: Bool) throws -> UIViewController {
    guard free, camera == nil, var top = root, top.viewIfLoaded?.window != nil else {
      throw BakeNativeModuleError(code: "E_UNAVAILABLE", "ActivityResult: the app cannot show a picker now")
    }
    while let next = top.presentedViewController {
      guard !next.isBeingDismissed, !next.isBeingPresented else {
        throw BakeNativeModuleError(code: "E_UNAVAILABLE", "A sheet is changing")
      }
      top = next
    }
    return top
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

extension SystemPickers: UIImagePickerControllerDelegate, UINavigationControllerDelegate {
  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    finishCamera(picker) { _ in nil }
  }

  func imagePickerController(_ picker: UIImagePickerController,
                             didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
    finishCamera(picker) { quality in
      let manager = FileManager.default
      let folder = manager.temporaryDirectory.appendingPathComponent("capture-\(UUID())", isDirectory: true)
      do {
        try manager.createDirectory(at: folder, withIntermediateDirectories: false)
        if picker.cameraCaptureMode == .video {
          guard let movie = info[.mediaURL] as? URL, movie.isFileURL,
                ["mov", "mp4", "m4v"].contains(movie.pathExtension.lowercased()) else {
            throw BakeNativeModuleError(code: "E_FAILED", "Missing or unsupported camera video")
          }
          let file = folder.appendingPathComponent("video.\(movie.pathExtension.lowercased())")
          try manager.moveItem(at: movie, to: file)
          return file
        }
        guard let image = info[.originalImage] as? UIImage, let data = image.jpegData(compressionQuality: quality)
        else { throw BakeNativeModuleError(code: "E_FAILED", "Cannot encode camera photo") }
        let file = folder.appendingPathComponent("photo.jpg")
        try data.write(to: file, options: .withoutOverwriting)
        return file
      } catch {
        try? manager.removeItem(at: folder)
        throw BakeNativeModuleError(code: "E_FAILED", "Camera capture failed: \(error.localizedDescription)")
      }
    }
  }
}

extension SystemPickers: PHPickerViewControllerDelegate {
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    photos.finish(picker, .success(results))
  }
}

extension SystemPickers: UIDocumentPickerDelegate {
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    documents.finish(controller, .success(urls))
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    documents.finish(controller, .success([]))
  }
}

/// A sheet that is swiped away tells neither delegate above.
extension SystemPickers: UIAdaptivePresentationControllerDelegate {
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    switch presentationController.presentedViewController {
    case let picker as UIImagePickerController: imagePickerControllerDidCancel(picker)
    case let picker as PHPickerViewController: photos.finish(picker, .success([]))
    case let picker as UIDocumentPickerViewController: documents.finish(picker, .success([]))
    default: break
    }
  }
}
