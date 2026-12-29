#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
#if os(iOS)
import CoreMotion

// Each subscription owns its manager until cancellation. Core Motion delivers
// updates serially and the JS subscriber rejects any already queued at removal.
private final class PreviewMotion: @unchecked Sendable {
  private let manager = CMMotionManager()
  private let queue = OperationQueue()

  func start(_ emit: @escaping @Sendable (MotionSample) -> Void) {
    guard manager.isAccelerometerAvailable else { return }
    queue.maxConcurrentOperationCount = 1
    manager.accelerometerUpdateInterval = 0.05
    manager.startAccelerometerUpdates(to: queue) { data, _ in
      guard let data else { return }
      let a = data.acceleration
      emit(MotionSample(x: a.x, y: a.y, z: a.z, timestamp: data.timestamp * 1000))
    }
  }

  func stop() {
    manager.stopAccelerometerUpdates()
  }
}
#endif

public final class DeviceMotionModule: DeviceMotionSpec {
  public init() {}

  public func onSample(emit: @escaping @Sendable (MotionSample) -> Void) throws -> BakeNativeSubscription {
    #if os(iOS)
    let motion = PreviewMotion()
    motion.start(emit)
    return BakeNativeSubscription { motion.stop() }
    #else
    return BakeNativeSubscription {}
    #endif
  }
}
