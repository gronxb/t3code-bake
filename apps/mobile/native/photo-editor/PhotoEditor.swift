#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public final class PhotoEditorModule: PhotoEditorSpec, @unchecked Sendable {
  // Rendering, encoding and all access to the retained pixels share one FIFO.
  private let queue = DispatchQueue(label: "PhotoEditor", qos: .userInitiated)
  private var images: [String: CGImage] = [:]

  public init() {}

  private func perform<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
    try await withCheckedThrowingContinuation { continuation in
      queue.async {
        continuation.resume(with: Result { try autoreleasepool(invoking: work) })
      }
    }
  }

  public func render(source: PhotoSource, edits: [PhotoEdit]) async throws -> PhotoPixels {
    try await perform { [self] in
      var image: CGImage
      switch (source.uri, source.handle) {
      case (let uri?, nil):
        // A leading resize can also bound decoding when no source bounds were supplied.
        let first = source.maxWidth == nil && source.maxHeight == nil && edits.first?.kind == .resize
          ? edits.first : nil
        image = try Self.decode(uri, width: source.maxWidth ?? first?.width, height: source.maxHeight ?? first?.height)
      case (nil, let handle?):
        image = try Self.resize(retained(handle), width: source.maxWidth, height: source.maxHeight)
      default:
        throw BakeNativeModuleError("Expected one file URI or image handle")
      }
      for edit in edits { image = try Self.apply(edit, to: image) }
      let handle = UUID().uuidString
      images[handle] = image
      return PhotoPixels(handle: handle, width: image.width, height: image.height)
    }
  }

  public func save(handle: String, output: PhotoOutput) async throws {
    try await perform { [self] in
      let image = try retained(handle)
      let url = try Self.file(output.uri)
      guard (0...1).contains(output.quality) else { throw BakeNativeModuleError("Invalid photo quality") }
      let type: UTType
      switch output.format.lowercased() {
      case "jpeg", "jpg": type = .jpeg
      case "png": type = .png
      default: throw BakeNativeModuleError("Unsupported photo encoding")
      }
      let data = NSMutableData()
      guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil)
      else { throw BakeNativeModuleError("Cannot create photo encoder") }
      let options = [kCGImageDestinationLossyCompressionQuality: output.quality] as CFDictionary
      CGImageDestinationAddImage(destination, image, type == .jpeg ? options : nil)
      guard CGImageDestinationFinalize(destination) else { throw BakeNativeModuleError("Cannot encode photo") }
      try (data as Data).write(to: url, options: .withoutOverwriting)
    }
  }

  public func release(handle: String) {
    queue.async { [self] in images[handle] = nil }
  }

  @MainActor public func releaseResources() {
    queue.async { [self] in images.removeAll() }
  }

  private func retained(_ handle: String) throws -> CGImage {
    guard let image = images[handle] else { throw BakeNativeModuleError("Unknown photo handle") }
    return image
  }

  private static func file(_ uri: String) throws -> URL {
    guard let url = URL(string: uri), url.isFileURL, url.path.hasPrefix("/"),
          url.host == nil || url.host == "" || url.host?.lowercased() == "localhost",
          url.user == nil, url.password == nil, url.port == nil, url.query == nil, url.fragment == nil,
          !url.path.contains("\0") else { throw BakeNativeModuleError("Expected a local file URL") }
    return url
  }

  private static func fit(_ w: Int, _ h: Int, width: Int?, height: Int?) throws -> (Int, Int) {
    let maxWidth = min(w, width ?? w)
    let maxHeight = min(h, height ?? h)
    guard maxWidth > 0, maxHeight > 0 else { throw BakeNativeModuleError("Invalid photo dimensions") }
    let scale = min(Double(maxWidth) / Double(w), Double(maxHeight) / Double(h))
    return (max(1, Int((Double(w) * scale).rounded())), max(1, Int((Double(h) * scale).rounded())))
  }

  private static func decode(_ uri: String, width: Int?, height: Int?) throws -> CGImage {
    let url = try file(uri)
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(url as CFURL, options),
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = properties[kCGImagePropertyPixelWidth] as? Int,
          let h = properties[kCGImagePropertyPixelHeight] as? Int else {
      throw BakeNativeModuleError("Cannot read photo dimensions")
    }
    // EXIF orientations 5–8 swap the display axes. ImageIO transforms the thumbnail itself.
    let swap = (5...8).contains(properties[kCGImagePropertyOrientation] as? Int ?? 1)
    let (x, y) = try fit(swap ? h : w, swap ? w : h, width: width, height: height)
    let settings: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: max(x, y),
      kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, settings as CFDictionary)
    else { throw BakeNativeModuleError("Cannot decode photo") }
    return try resize(image, width: x, height: y)
  }

  private static func resize(_ image: CGImage, width: Int?, height: Int?) throws -> CGImage {
    let (w, h) = try fit(image.width, image.height, width: width, height: height)
    if w == image.width && h == image.height { return image }
    return try bitmap(w, h) { context in
      context.interpolationQuality = .high
      context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
  }

  private static func apply(_ edit: PhotoEdit, to image: CGImage) throws -> CGImage {
    let w = image.width, h = image.height
    switch edit.kind {
    case .resize:
      guard edit.width != nil || edit.height != nil else { throw BakeNativeModuleError("Missing resize bounds") }
      return try resize(image, width: edit.width, height: edit.height)
    case .crop:
      guard let x = edit.originX, let y = edit.originY, let width = edit.width, let height = edit.height,
            x >= 0, y >= 0, width > 0, height > 0, x <= w - width, y <= h - height,
            let result = image.cropping(to: CGRect(x: x, y: y, width: width, height: height))
      else { throw BakeNativeModuleError("Invalid photo crop") }
      return result
    case .horizontal, .vertical:
      return try bitmap(w, h) { context in
        let horizontal = edit.kind == .horizontal
        context.translateBy(x: horizontal ? CGFloat(w) : 0, y: horizontal ? 0 : CGFloat(h))
        context.scaleBy(x: horizontal ? -1 : 1, y: horizontal ? 1 : -1)
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
      }
    case .rotate:
      guard let degrees = edit.degrees, degrees.isFinite else { throw BakeNativeModuleError("Invalid rotation") }
      let angle = -degrees.truncatingRemainder(dividingBy: 360) * .pi / 180
      let c = abs(cos(angle)), s = abs(sin(angle))
      // Exact quarter turns must not acquire a transparent row from floating point error.
      let width = Int(ceil(Double(w) * c + Double(h) * s - 1e-9))
      let height = Int(ceil(Double(h) * c + Double(w) * s - 1e-9))
      return try bitmap(width, height) { context in
        context.translateBy(x: CGFloat(width) / 2, y: CGFloat(height) / 2)
        context.rotate(by: angle)
        context.draw(image, in: CGRect(x: -CGFloat(w) / 2, y: -CGFloat(h) / 2,
                                       width: CGFloat(w), height: CGFloat(h)))
      }
    }
  }

  private static func bitmap(_ width: Int, _ height: Int, draw: (CGContext) -> Void) throws -> CGImage {
    guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { throw BakeNativeModuleError("Cannot allocate photo bitmap") }
    draw(context)
    guard let result = context.makeImage() else { throw BakeNativeModuleError("Cannot render photo") }
    return result
  }
}
