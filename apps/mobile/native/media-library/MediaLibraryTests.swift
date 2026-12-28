#if os(macOS)
import UniformTypeIdentifiers
import XCTest
@testable import BakeNativeAppModules

final class MediaLibraryTests: XCTestCase {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private var source: URL { folder.appendingPathComponent("local #1%.png") }
  private let bytes = Data([0x89, 0x50, 0x4e, 0x47, 0, 255])

  override func setUpWithError() throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    try bytes.write(to: source)
  }

  override func tearDownWithError() throws {
    defer { try? FileManager.default.removeItem(at: folder) }
    XCTAssertEqual(try Data(contentsOf: source), bytes, "Saving must preserve the source")
  }

  func testCopiesOnlyToTheChosenURLBeforeResolving() async throws {
    let output = folder.appendingPathComponent("chosen.png")
    let module = MediaLibraryModule { name, type in
      XCTAssertEqual(name, "suggested.png")
      XCTAssertEqual(type, .png)
      return output
    }
    let saved = try await module.save(uri: source.absoluteString, mimeType: " IMAGE/PNG; version=1", name: "suggested.png")
    XCTAssertTrue(saved)
    XCTAssertEqual(try Data(contentsOf: output), bytes)
    XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appendingPathComponent("suggested.png").path))
  }

  func testDismissalReturnsFalseWithoutCopying() async throws {
    let module = MediaLibraryModule { name, type in
      XCTAssertEqual(name, "clip.mov")
      XCTAssertEqual(type, .quickTimeMovie)
      return nil
    }
    let saved = try await module.save(uri: source.absoluteString, mimeType: "video/quicktime", name: "clip.mov")
    XCTAssertFalse(saved)
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), [source.lastPathComponent])
  }

  func testRejectsInvalidRequestsBeforeChoosing() async throws {
    let module = MediaLibraryModule { _, _ in XCTFail("Unexpected save panel"); return nil }
    let uri = source.absoluteString
    let link = folder.appendingPathComponent("alias.png")
    try FileManager.default.createSymbolicLink(at: link, withDestinationURL: source)
    for bad in ["https://example.org/test.png", "file://remote/path.png", uri + "?x", uri + "#x",
                source.path, folder.absoluteString, link.absoluteString, uri + ".missing"] {
      await reject(module, uri: bad)
    }
    for bad in ["", "audio/mp4", "image/", "video/fake", "image/pngx"] {
      await reject(module, uri: uri, mime: bad)
    }
    for bad in [" ", ".", "..", "../x", "a\\b", "a:b", "x\n.png", "a\0b"] {
      await reject(module, uri: uri, name: bad)
    }
  }

  func testRefusesSourceAliasesAndPropagatesCopyFailure() async throws {
    let link = folder.appendingPathComponent("hardlink.png")
    try FileManager.default.linkItem(at: source, to: link)
    for target in [source, link, folder, folder.appendingPathComponent("missing/child.png")] {
      await reject(MediaLibraryModule { _, _ in target }, uri: source.absoluteString)
    }
    XCTAssertEqual(try Data(contentsOf: link), bytes)
  }

  func testTaskCancellationWhileChoosingDoesNotWrite() async throws {
    let output = folder.appendingPathComponent("cancelled.png")
    let module = MediaLibraryModule { _, _ in
      withUnsafeCurrentTask { $0?.cancel() }
      return output
    }
    let uri = source.absoluteString
    let task = Task { try await module.save(uri: uri, mimeType: "image/png", name: "x.png") }
    do { _ = try await task.value; XCTFail("Expected cancellation") } catch is CancellationError {}
    XCTAssertFalse(FileManager.default.fileExists(atPath: output.path))
  }

  private func reject(_ module: MediaLibraryModule, uri: String, mime: String = "image/png", name: String = "x.png") async {
    do {
      _ = try await module.save(uri: uri, mimeType: mime, name: name)
      XCTFail("Expected a rejected save")
    } catch {}
  }
}
#endif
