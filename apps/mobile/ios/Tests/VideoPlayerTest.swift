// On macOS, use the generated VideoPlayer plugin sources and a fresh disposable test home:
// swiftc -DBAKE_GPUI <plugin-dir>/*.swift ios/Tests/VideoPlayerTest.swift -o <output>
// HOME="$testRoot" CFFIXED_USER_HOME="$testRoot" VIDEO_TEST_ROOT="$testRoot" <output>
import AVFoundation
import ImageIO
import UniformTypeIdentifiers
import Foundation

@main
struct VideoPlayerTest {
  static func main() async throws {
    let fs = FileManager.default
    guard let path = ProcessInfo.processInfo.environment["VIDEO_TEST_ROOT"] else {
      fatalError("Set VIDEO_TEST_ROOT to a fresh disposable test home")
    }
    let root = URL(fileURLWithPath: path, isDirectory: true)
    let home = AppDirectories.current.documents
    let cache = AppDirectories.current.cache
    for folder in [home, cache] {
      precondition(folder.path.hasPrefix(root.path + "/") && !fs.fileExists(atPath: folder.path))
    }
    let sibling = home.deletingLastPathComponent().appendingPathComponent("Documents-other")
    try fs.createDirectory(at: home, withIntermediateDirectories: true)
    try fs.createDirectory(at: sibling, withIntermediateDirectories: true)
    let file = home.appendingPathComponent("a clip.mov")
    let outside = sibling.appendingPathComponent("other.mov")
    try Data([1]).write(to: file)
    try Data([2]).write(to: outside)
    let link = home.appendingPathComponent("link.mov")
    try fs.createSymbolicLink(at: link, withDestinationURL: outside)
    let arbitrary = root.appendingPathComponent("arbitrary.mov")
    try Data([3]).write(to: arbitrary)
    let directoryLink = home.appendingPathComponent("escape")
    try fs.createSymbolicLink(at: directoryLink, withDestinationURL: sibling)
    let local = try VideoInput.url(file.absoluteString)
    precondition(local == file.resolvingSymlinksInPath())
    for raw in ["https://example.org/a?token=a%2Bb", "http://localhost:9000/clip"] {
      let remote = try VideoInput.url(raw)
      precondition(remote.absoluteString == raw)
    }
    for raw in ["", "https:///missing-host", "data:video/mp4,abc", "content://media/123",
                "file://server/share/file.mov", file.path, home.absoluteString, outside.absoluteString,
                arbitrary.absoluteString, directoryLink.appendingPathComponent("other.mov").absoluteString,
                link.absoluteString, home.appendingPathComponent("missing").absoluteString,
                home.absoluteString + "/../app-other/other.mov"] {
      do {
        _ = try VideoInput.url(raw)
        fatalError("Accepted invalid video source: \(raw)")
      } catch VideoInput.Failure.invalidSource {}
    }

    precondition(VideoInput.edge(Int.max) == 2048 && VideoInput.edge(480) == 480)
    precondition(VideoInput.edge(-2) == 1)
    precondition(VideoInput.position(-1, duration: 10) == 0)
    precondition(VideoInput.position(12, duration: 10) == 10)
    precondition(VideoInput.position(12, duration: .nan) == 12)
    precondition(VideoInput.position(.infinity, duration: 20) == 0)
    let handles = VideoHandles()
    let ids = await withTaskGroup(of: Int.self) { group in
      for _ in 0..<1000 { group.addTask { handles.next() } }
      var result = Set<Int>()
      for await id in group { result.insert(id) }
      return result
    }
    precondition(ids == Set(1...1000))
    try await verifyPoster(in: home, cache: cache)
    print("Video source, symlink confinement, seek, poster bounds and concurrent handle tests passed")
  }

  static func writeMovie(_ movie: URL, colors: [UInt32], fps: Int32) async throws {
    let writer = try AVAssetWriter(outputURL: movie, fileType: .mov)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 96, AVVideoHeightKey: 64
    ])
    input.transform = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 64, ty: 0)
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: 96, kCVPixelBufferHeightKey as String: 64
    ])
    writer.add(input)
    guard writer.startWriting() else { throw writer.error ?? VideoInput.Failure.invalidFrame }
    writer.startSession(atSourceTime: .zero)
    for (index, color) in colors.enumerated() {
      while !input.isReadyForMoreMediaData {
        guard writer.status == .writing else { throw writer.error ?? VideoInput.Failure.invalidFrame }
        try await Task.sleep(nanoseconds: 1_000_000)
      }
      var buffer: CVPixelBuffer?
      guard let pool = adaptor.pixelBufferPool,
            CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer) == kCVReturnSuccess,
            let buffer else { fatalError("Cannot allocate the fixture frame") }
      CVPixelBufferLockBaseAddress(buffer, [])
      let bytes = CVPixelBufferGetBaseAddress(buffer)!
      for row in 0..<64 {
        let pixels = bytes.advanced(by: row * CVPixelBufferGetBytesPerRow(buffer))
        pixels.initializeMemory(as: UInt32.self, repeating: color, count: 96)
      }
      CVPixelBufferUnlockBaseAddress(buffer, [])
      let time = CMTime(value: Int64(index), timescale: fps)
      guard adaptor.append(buffer, withPresentationTime: time) else { fatalError("Cannot write frame") }
    }
    writer.endSession(atSourceTime: CMTime(value: Int64(colors.count), timescale: fps))
    input.markAsFinished()
    await writer.finishWriting()
    guard writer.status == .completed else { throw writer.error ?? VideoInput.Failure.invalidFrame }
    let audio = try await AVURLAsset(url: movie).loadTracks(withMediaType: .audio)
    precondition(audio.isEmpty)
  }

  static func verifyTimes(in home: URL, module: VideoPlayerModule) async throws {
    let movie = home.appendingPathComponent("red-then-blue.mov")
    let colors: [UInt32] = (0..<16).map { $0 < 8 ? 0xffe01010 : 0xff1010e0 }
    try await writeMovie(movie, colors: colors, fps: 8)
    // 1.25 is on a frame boundary. 1.27 is between samples in the blue half.
    for seconds in [0.0, 1.25, 1.27] {
      let poster = try await module.thumbnail(uri: movie.absoluteString, timeSec: seconds, maxEdge: 48)
      let file = try VideoInput.url(poster.uri)
      guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
            let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
            let pixel = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                  space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { fatalError("Cannot decode poster") }
      precondition(image.width == 32 && image.height == 48)
      pixel.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
      let rgb = pixel.data!.assumingMemoryBound(to: UInt8.self)
      let red = rgb[0] > 170 && rgb[1] < 50 && rgb[2] < 50
      let blue = rgb[2] > 170 && rgb[1] < 50 && rgb[0] < 50
      let sample = "Poster at \(seconds)s decoded RGB \(rgb[0]), \(rgb[1]), \(rgb[2])"
      precondition(seconds == 0 ? red : blue, sample)
      print(sample)
    }
  }

  static func verifyPoster(in home: URL, cache: URL) async throws {
    let movie = home.appendingPathComponent("portrait.mov")
    try await writeMovie(movie, colors: [0xff204080], fps: 1)

    let module = VideoPlayerModule()
    let poster = try await module.thumbnail(uri: movie.absoluteString, timeSec: 0, maxEdge: 48)
    let file = try VideoInput.url(poster.uri)
    precondition(file.deletingLastPathComponent().path == cache.path)
    precondition(poster.width == 32 && poster.height == 48)
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
          CGImageSourceGetType(source) as String? == UTType.jpeg.identifier,
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { fatalError("Invalid JPEG") }
    precondition(image.width == 32 && image.height == 48)
    try await verifyTimes(in: home, module: module)
    // Replacing the app cache itself must not redirect either reads or writes.
    let fs = FileManager.default
    let moved = cache.deletingLastPathComponent().appendingPathComponent("redirected")
    try fs.moveItem(at: cache, to: moved)
    try fs.createSymbolicLink(at: cache, withDestinationURL: moved)
    do {
      _ = try VideoInput.url(poster.uri)
      fatalError("Accepted a redirected cache")
    } catch VideoInput.Failure.invalidSource {}
    do {
      _ = try await module.thumbnail(uri: movie.absoluteString, timeSec: 0, maxEdge: 24)
      fatalError("Wrote a poster through a redirected cache")
    } catch VideoInput.Failure.invalidSource {}
    print("Silent 96x64 source, rotated 90 degrees, decoded to 32x48 JPEG in the app cache")
  }
}
