#if os(macOS)
import AVFoundation

private struct SurfaceProps: Decodable {
  enum Fit: String, Decodable { case contain, cover, fill }
  let playerId: Int
  let contentFit: Fit
}

public typealias VideoSurfaceEmit = @convention(c) (
  UnsafeMutableRawPointer?, UInt64, UInt32, UInt32, UnsafePointer<UInt8>, Int
) -> Void

@MainActor
private final class VideoSubscription {
  let frames: VideoFrames

  init(_ frames: VideoFrames) {
    self.frames = frames
  }
}

@_cdecl("bake_surface_VideoPlayer_v1_name")
public func videoSurfaceName() -> UnsafePointer<CChar> {
  let name: StaticString = "VideoSurface"
  return UnsafeRawPointer(name.utf8Start).assumingMemoryBound(to: CChar.self)
}

// The host owns each handle from open through exactly one close on the GUI thread.
@MainActor
@_cdecl("bake_surface_VideoPlayer_v1_open")
public func videoSurfaceOpen(_ payload: UnsafePointer<UInt8>?, _ length: Int) -> UnsafeMutableRawPointer? {
  guard let payload, length > 0,
        let json = String(bytes: UnsafeBufferPointer(start: payload, count: length), encoding: .utf8),
        !json.utf8.contains(0),
        let props = try? JSONDecoder().decode(SurfaceProps.self, from: Data(json.utf8)),
        props.playerId > 0, let frames = VideoTrack.subscribe(playerId: props.playerId) else { return nil }
  return Unmanaged.passRetained(VideoSubscription(frames)).toOpaque()
}

@MainActor
@_cdecl("bake_surface_VideoPlayer_v1_close")
public func videoSurfaceClose(_ handle: UnsafeMutableRawPointer?) {
  guard let handle else { return }
  let subscription = Unmanaged<VideoSubscription>.fromOpaque(handle).takeRetainedValue()
  subscription.frames.unsubscribe()
}

@MainActor
@_cdecl("bake_surface_VideoPlayer_v1_read")
public func videoSurfaceRead(_ handle: UnsafeMutableRawPointer?, _ lastSequence: UInt64,
                             _ context: UnsafeMutableRawPointer?, _ emit: VideoSurfaceEmit?) -> UInt32 {
  guard let handle else { return 0 }
  let frames = Unmanaged<VideoSubscription>.fromOpaque(handle).takeUnretainedValue().frames
  let flags: UInt32 = frames.expectsFrame ? 1 : 0
  guard let buffer = frames.latest else { return lastSequence == 0 ? flags : flags | 2 }
  guard frames.sequence != lastSequence, let emit else { return flags }
  let sequence = frames.sequence
  let delivered = withPackedBGRA(buffer) { width, height, bytes, length in
    emit(context, sequence, width, height, bytes, length)
  }
  return delivered ? flags : flags | 2
}

// CVPixelBuffer rows can contain alignment padding. The callback borrows only opaque BGRA pixels.
func withPackedBGRA(_ buffer: CVPixelBuffer,
                    _ body: (UInt32, UInt32, UnsafePointer<UInt8>, Int) -> Void) -> Bool {
  let width = CVPixelBufferGetWidth(buffer)
  let height = CVPixelBufferGetHeight(buffer)
  let stride = CVPixelBufferGetBytesPerRow(buffer)
  guard width > 0, height > 0, width <= 32_000_000 / height, stride >= width * 4,
        CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA,
        CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { return false }
  defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
  guard let base = CVPixelBufferGetBaseAddress(buffer) else { return false }
  let count = width * height
  let pixels = UnsafeMutablePointer<UInt32>.allocate(capacity: count)
  defer { pixels.deallocate() }
  for y in 0..<height {
    let row = base.advanced(by: y * stride)
    let target = pixels.advanced(by: y * width)
    for x in 0..<width {
      target[x] = row.loadUnaligned(fromByteOffset: x * 4, as: UInt32.self) | 0xff000000
    }
  }
  body(UInt32(width), UInt32(height), UnsafeRawPointer(pixels).assumingMemoryBound(to: UInt8.self), count * 4)
  return true
}
#endif
