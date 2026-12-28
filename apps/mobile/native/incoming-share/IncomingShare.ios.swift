#if os(iOS)
#if canImport(BakeNativeApple)
import BakeNativeApple
#else
import BakeNativeKit
#endif
import Foundation
import UIKit

public final class IncomingShareModule: IncomingShareSpec, @unchecked Sendable {
  private let inbox = ShareInbox.configured()

  public init() {}

  public func peek() async throws -> String {
    guard let batch = try inbox?.head() else { return "" }
    return String(decoding: try JSONEncoder().encode(batch), as: UTF8.self)
  }

  public func acknowledge(id: String) async throws -> Bool {
    try inbox?.acknowledge(id) ?? false
  }

  public func onPending(emit: @escaping @Sendable (String) -> Void) throws -> BakeNativeSubscription {
    guard let inbox else { return BakeNativeSubscription {} }
    let queue = DispatchQueue(label: "IncomingShare.pending")
    let check: @Sendable () -> Void = {
      if let batch = try? inbox.head() { emit(batch.id) }
    }
    try FileManager.default.createDirectory(at: inbox.root, withIntermediateDirectories: true)
    let fd = open(inbox.root.path, O_EVTONLY)
    guard fd >= 0 else { throw POSIXError(.EIO) }
    let watcher = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: .write, queue: queue)
    watcher.setEventHandler(handler: check)
    watcher.setCancelHandler { close(fd) }
    watcher.resume()
    let center = NotificationCenter.default
    let active = center.addObserver(forName: UIApplication.didBecomeActiveNotification,
                                    object: nil, queue: nil) { _ in queue.async(execute: check) }
    queue.async(execute: check)
    return BakeNativeSubscription {
      center.removeObserver(active)
      watcher.cancel()
    }
  }
}
#endif
