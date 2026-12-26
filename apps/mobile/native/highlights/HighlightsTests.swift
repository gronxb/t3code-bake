import XCTest

final class HighlightsTests: XCTestCase {
  func testTokensCoverTheCodeAndLinesEnd() throws {
    let records = try XCTUnwrap(HighlightsModule().tokenize(code: "é\nb", language: 1))
    XCTAssertEqual(records.count % 2, 0)
    // The line break is the second UTF-16 unit, and the last token ends with the code.
    let lineEnds = stride(from: 0, to: records.count, by: 2).filter { records[$0 + 1] == 4_294_967_295 }
    XCTAssertEqual(lineEnds.map { records[$0] }, [2])
    XCTAssertEqual(records[records.count - 2], 3)
  }

  func testThereIsNoSuchLanguage() {
    XCTAssertNil(HighlightsModule().tokenize(code: "a", language: 256))
    XCTAssertNil(HighlightsModule().tokenize(code: "a", language: -1))
  }
}
