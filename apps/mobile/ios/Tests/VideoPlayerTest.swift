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

  static func writeMovie(_ movie: URL, colors: [UInt32], fps: Int32, markers: Bool = false) async throws {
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
        if markers && (8..<24).contains(row) {
          let line = pixels.assumingMemoryBound(to: UInt32.self)
          for x in 8..<24 {
            line[x] = 0xff10e010
            line[x + 64] = 0xffe0e010
          }
        }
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
    #if os(macOS)
    try await verifyFrames(movie, module: VideoPlayerModule())
    #endif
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

  #if os(macOS)
  static func verifyPacking() {
    var image: CVPixelBuffer?
    let attributes = [kCVPixelBufferBytesPerRowAlignmentKey as String: 64] as CFDictionary
    precondition(CVPixelBufferCreate(nil, 2, 2, kCVPixelFormatType_32BGRA, attributes, &image) == kCVReturnSuccess)
    let buffer = image!
    let stride = CVPixelBufferGetBytesPerRow(buffer)
    precondition(stride > 8)
    precondition(CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess)
    let base = CVPixelBufferGetBaseAddress(buffer)!
    for i in 0..<2 {
      let row = base.advanced(by: i * stride).assumingMemoryBound(to: UInt8.self)
      for x in 0..<8 { row[x] = UInt8(i * 8 + x) }
    }
    CVPixelBufferUnlockBaseAddress(buffer, [])
    let packed = withPackedBGRA(buffer) { w, h, bytes, length in
      precondition(w == 2 && h == 2 && length == 16)
      precondition(Array(UnsafeBufferPointer(start: bytes, count: length)) ==
        [0, 1, 2, 255, 4, 5, 6, 255, 8, 9, 10, 255, 12, 13, 14, 255])
    }
    precondition(packed)
  }

  private final class Sample {
    var sequence: UInt64 = 0
    var calls = 0
    var blue = false
  }

  @MainActor
  static func verifySurface(id: Int, track: VideoTrack) async throws {
    verifyPacking()
    precondition(String(cString: videoSurfaceName()) == "VideoSurface")
    func open(_ json: String) -> UnsafeMutableRawPointer? {
      Array(json.utf8).withUnsafeBufferPointer { videoSurfaceOpen($0.baseAddress, $0.count) }
    }
    let props = "{\"playerId\":\(id),\"contentFit\":\"contain\",\"extra\":true}"
    precondition(open("{}") == nil && open(props.replacingOccurrences(of: "contain", with: "bad")) == nil)
    precondition(open("{\"playerId\":true,\"contentFit\":\"cover\"}") == nil)
    let first = open(props)!
    let second = open(props)!
    precondition(first != second && track.player.currentItem!.outputs.count == 1)
    videoSurfaceClose(first)
    let sample = Sample()
    func read() -> UInt32 {
      let before = sample.calls
      let flags = videoSurfaceRead(second, sample.sequence, Unmanaged.passUnretained(sample).toOpaque()) {
        context, sequence, w, h, bytes, length in
        let result = Unmanaged<Sample>.fromOpaque(context!).takeUnretainedValue()
        precondition(sequence > 0 && result.sequence != sequence)
        precondition(w == 64 && h == 96, "Expected clockwise portrait, got \(w)x\(h)")
        precondition(length == Int(w * h) * 4 && bytes[3] == 255)
        // Green at source top left and yellow at top right rotate onto the right edge.
        let green = bytes.advanced(by: (16 * 64 + 48) * 4)
        let yellow = bytes.advanced(by: (80 * 64 + 48) * 4)
        precondition(green[0] < 50 && green[1] > 170 && green[2] < 50)
        precondition(yellow[0] < 50 && yellow[1] > 170 && yellow[2] > 170)
        precondition((bytes[0] > 170 && bytes[2] < 50) || (bytes[2] > 170 && bytes[0] < 50))
        result.blue = bytes[0] > 170
        result.sequence = sequence
        result.calls += 1
      }
      precondition(sample.calls <= before + 1)
      return flags
    }
    for _ in 0..<100 {
      let flags = read()
      if sample.calls > 0 { break }
      precondition(flags == 1)
      try await Task.sleep(for: .milliseconds(10))
    }
    precondition(sample.calls == 1 && !sample.blue)
    precondition(read() == 0 && sample.calls == 1)
    track.play()
    var requested = false
    for _ in 0..<150 {
      if read() == 1 { requested = true }
      if sample.blue { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    precondition(requested && sample.blue)
    track.clear()
    let calls = sample.calls
    precondition(read() == 2 && sample.calls == calls)
    videoSurfaceClose(second)
    print("Surface packing, subscriptions, playback, sequences and clear passed")
  }

  @MainActor
  static func verifyFrames(_ movie: URL, module: VideoPlayerModule) async throws {
    let id = try module.create()
    await withCheckedContinuation { ready in
      DispatchQueue.main.async { ready.resume() }
    }
    let track = VideoTrack.find(id)!
    try await module.load(playerId: id, uri: movie.absoluteString)
    let first = track.player.currentItem!
    precondition(first.outputs.isEmpty)
    var updates = 0
    var clears = 0
    weak var observed: VideoFrames?
    let frames = VideoTrack.attachFrames(playerId: id) {
      updates += 1
      if observed?.latest == nil { clears += 1 }
    }!
    observed = frames
    func expect(red: Bool) async throws {
      for _ in 0..<250 {
        if let buffer = frames.latest {
          precondition(CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA)
          precondition(CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess)
          defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
          let bytes = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
          if bytes[red ? 2 : 0] > 170 && bytes[red ? 0 : 2] < 50 && bytes[1] < 50 {
            print("Native BGRA", bytes[0], bytes[1], bytes[2], bytes[3])
            return
          }
        }
        try await Task.sleep(for: .milliseconds(20))
      }
      fatalError("Missing native frame at \(track.player.currentTime().seconds)s, expected red = \(red), updates = \(updates)")
    }
    try await expect(red: true)
    precondition(updates > 0)
    track.play()
    try await expect(red: false)
    track.pause()
    let paused = updates
    try await Task.sleep(for: .milliseconds(150))
    precondition(updates == paused)
    try await module.load(playerId: id, uri: movie.absoluteString)
    precondition(first.outputs.isEmpty && clears == 1)
    try await expect(red: true)
    // Pin the destination so the default keyframe seek cannot land back at zero.
    let reached = await track.player.seek(to: CMTime(value: 10, timescale: 8),
                                          toleranceBefore: .zero, toleranceAfter: .zero)
    precondition(reached)
    try await expect(red: false)
    track.clear()
    precondition(frames.latest == nil)
    try await module.load(playerId: id, uri: movie.absoluteString)
    try await expect(red: true)
    precondition(track.player.timeControlStatus == .paused && track.player.currentTime().seconds == 0)
    module.seek(playerId: id, seconds: 1.25)
    try await expect(red: false)
    let position = track.player.currentTime().seconds
    precondition(track.player.timeControlStatus == .paused && abs(position - 1.25) < 0.001)
    print("Paused module seek delivered blue at \(position)s")
    frames.detach()
    precondition(frames.latest == nil && track.player.currentItem!.outputs.isEmpty)
    let detached = updates
    try await module.load(playerId: id, uri: movie.absoluteString)
    precondition(track.player.currentItem!.outputs.isEmpty && updates == detached)
    let marked = movie.deletingLastPathComponent().appendingPathComponent("marked.mov")
    let colors: [UInt32] = (0..<16).map { $0 < 8 ? 0xffe01010 : 0xff1010e0 }
    try await writeMovie(marked, colors: colors, fps: 8, markers: true)
    try await module.load(playerId: id, uri: marked.absoluteString)
    try await verifySurface(id: id, track: track)
    try await module.load(playerId: id, uri: movie.absoluteString)
    let next = VideoTrack.attachFrames(playerId: id) {}!
    precondition(track.player.currentItem!.outputs.count == 1)
    module.releaseResources()
    precondition(VideoTrack.find(id) == nil && next.latest == nil)
  }
  #endif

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
