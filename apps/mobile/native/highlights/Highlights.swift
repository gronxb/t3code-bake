// Highlights on iOS and macOS: the C lexer in HighlightsC.xcframework, which
// scripts/build-highlights.mts compiles. Spec: Highlights.native.ts next to this file.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import HighlightsC

/// `native.Highlights`: @pierre/highlights compiled to C.
public final class HighlightsModule: HighlightsSpec, @unchecked Sendable {
  // The lexer's memory is global, and the records stay in it until the next call.
  private static let lock = NSLock()

  public init() {}

  public func tokenize(code: String, language: Int) -> [Int]? {
    guard let language = UInt8(exactly: language) else { return nil }
    Self.lock.lock()
    defer { Self.lock.unlock() }
    var code = code
    var records: UnsafePointer<UInt32>?
    let count = code.withUTF8 { t3_highlights_tokenize($0.baseAddress, $0.count, language, &records) }
    guard count >= 0 else { return nil }
    return UnsafeBufferPointer(start: records, count: Int(count)).map(Int.init)
  }
}
