import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import BakeNativeAppModules

final class PhotoEditorTests: XCTestCase {
  private let editor = PhotoEditorModule()
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  override func setUpWithError() throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
  }

  override func tearDownWithError() throws {
    try FileManager.default.removeItem(at: folder)
  }

  // Raw rows in display order: red/blue above green/yellow.
  private func fixture(orientation: Int = 1) throws -> URL {
    let url = folder.appendingPathComponent("camera photo.jpg")
    let context = try XCTUnwrap(CGContext(data: nil, width: 160, height: 80, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
    for (x, y, red, green, blue) in [(0, 40, 1, 0, 0), (80, 40, 0, 0, 1), (0, 0, 0, 1, 0), (80, 0, 1, 1, 0)] {
      context.setFillColor(red: CGFloat(red), green: CGFloat(green), blue: CGFloat(blue), alpha: 1)
      context.fill(CGRect(x: x, y: y, width: 80, height: 40))
    }
    let destination = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, try XCTUnwrap(context.makeImage()),
      [kCGImagePropertyOrientation: orientation] as CFDictionary)
    XCTAssertTrue(CGImageDestinationFinalize(destination))
    return url
  }

  private func saved(_ pixels: PhotoPixels, format: String = "png") async throws -> CGImage {
    let url = folder.appendingPathComponent(UUID().uuidString)
    try await editor.save(handle: pixels.handle, output: .init(uri: url.absoluteString, format: format, quality: 0.9))
    let source = try XCTUnwrap(CGImageSourceCreateWithURL(url as CFURL, nil))
    XCTAssertEqual(CGImageSourceGetType(source) as String?, format == "png" ? "public.png" : "public.jpeg")
    let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    XCTAssertEqual([image.width, image.height], [pixels.width, pixels.height])
    return image
  }

  private func color(_ image: CGImage, _ x: Int, _ y: Int) throws -> [Bool] {
    let pixel = try XCTUnwrap(image.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)))
    let context = try XCTUnwrap(CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.draw(pixel, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    let bytes = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
    return (0..<3).map { bytes[$0] > 128 }
  }

  private func rejects<T>(_ action: () async throws -> T, line: UInt = #line) async {
    do {
      _ = try await action()
      XCTFail("Expected photo operation to fail", line: line)
    } catch {}
  }

  func testEXIFBeforeSingleAxisFitAndCrop() async throws {
    let url = try fixture(orientation: 6)
    let photo = try await editor.render(source: .init(uri: url.absoluteString, maxWidth: 32), edits: [])
    XCTAssertEqual([photo.width, photo.height], [32, 64])
    let topLeft = try await editor.render(source: .init(handle: photo.handle),
      edits: [.init(kind: .crop, width: 16, height: 32, originX: 0, originY: 0)])
    let crop = try await saved(topLeft, format: "jpeg")
    XCTAssertEqual(try color(crop, 8, 16), [false, true, false])
    let original = try await saved(photo)
    XCTAssertEqual(try color(original, 24, 48), [false, false, true])
  }

  func testOrderedTransformsAndIndependentHandles() async throws {
    let url = try fixture()
    let source = try await editor.render(source: .init(uri: url.absoluteString, maxHeight: 400), edits: [])
    XCTAssertEqual([source.width, source.height], [160, 80])
    let result = try await editor.render(source: .init(handle: source.handle), edits: [
      .init(kind: .horizontal), .init(kind: .crop, width: 80, height: 80, originX: 0, originY: 0),
      .init(kind: .vertical), .init(kind: .rotate, degrees: 90), .init(kind: .resize, width: 40, height: 60),
    ])
    XCTAssertNotEqual(source.handle, result.handle)
    XCTAssertEqual([result.width, result.height], [40, 40])
    let original = try await saved(source)
    XCTAssertEqual(try color(original, 20, 20), [true, false, false])
    editor.release(handle: source.handle)
    editor.release(handle: source.handle)
    await rejects { try await editor.render(source: .init(handle: source.handle), edits: []) }
    let edited = try await saved(result)
    XCTAssertEqual(try color(edited, 10, 20), [false, false, true])
    XCTAssertEqual(try color(edited, 30, 20), [true, true, false])
    await editor.releaseResources()
    await rejects { try await self.saved(result) }
  }

  func testResizeDoesNotEnlargeAndRotationSwapsAxes() async throws {
    let url = try fixture()
    let small = try await editor.render(source: .init(uri: url.absoluteString), edits: [
      .init(kind: .resize, height: 20), .init(kind: .rotate, degrees: -90), .init(kind: .resize, width: 400),
    ])
    XCTAssertEqual([small.width, small.height], [20, 40])
    let image = try await saved(small)
    XCTAssertEqual(try color(image, 5, 10), [false, false, true])
  }

  func testConcurrentSavesHaveOneWinner() async throws {
    let url = try fixture()
    let photo = try await editor.render(source: .init(uri: url.absoluteString), edits: [])
    let target = folder.appendingPathComponent("shared.png")
    let output = PhotoOutput(uri: target.absoluteString, format: "png", quality: 1)
    let editor = self.editor
    let writes = await withTaskGroup(of: Bool.self) { group in
      for _ in 0..<2 {
        group.addTask {
          do {
            try await editor.save(handle: photo.handle, output: output)
            return true
          } catch { return false }
        }
      }
      var count = 0
      for await wrote in group where wrote { count += 1 }
      return count
    }
    XCTAssertEqual(writes, 1)
    let source = try XCTUnwrap(CGImageSourceCreateWithURL(target as CFURL, nil))
    let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    XCTAssertEqual(try color(image, 20, 20), [true, false, false])
  }

  func testInvalidInputsAndNoOverwrite() async throws {
    let url = try fixture()
    let bytes = try Data(contentsOf: url)
    let image = try await editor.render(source: .init(uri: url.absoluteString), edits: [])
    let remote = "file://example.org/invalid.png"
    for source in [PhotoSource(), .init(uri: remote), .init(uri: "https://example.org/photo"),
                   .init(uri: url.absoluteString, handle: image.handle), .init(handle: image.handle, maxWidth: 0)] {
      await rejects { try await editor.render(source: source, edits: []) }
    }
    for edit in [PhotoEdit(kind: .crop, width: 1, height: 1, originX: Int.max, originY: 0),
                 .init(kind: .resize, height: -1), .init(kind: .rotate, degrees: .nan)] {
      await rejects { try await editor.render(source: .init(handle: image.handle), edits: [edit]) }
    }
    let out = folder.appendingPathComponent("out.webp")
    for output in [PhotoOutput(uri: url.absoluteString, format: "png", quality: 1),
                   .init(uri: remote, format: "png", quality: 1),
                   .init(uri: out.absoluteString, format: "webp", quality: 1),
                   .init(uri: out.absoluteString, format: "jpeg", quality: 1.1)] {
      await rejects { try await editor.save(handle: image.handle, output: output) }
    }
    XCTAssertEqual(try Data(contentsOf: url), bytes)
    XCTAssertFalse(FileManager.default.fileExists(atPath: out.path))
  }
}
