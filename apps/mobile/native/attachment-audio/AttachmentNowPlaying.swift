import Foundation
import MediaPlayer

// The system command center is process-wide, including across JS root replacements.
@MainActor final class AttachmentNowPlaying {
  typealias Handler = @Sendable (Bool?) -> Bool
  static let shared = AttachmentNowPlaying(publish: { info in
    let center = MPNowPlayingInfoCenter.default()
    center.nowPlayingInfo = info
    #if os(macOS)
    let rate = info?[MPNowPlayingInfoPropertyPlaybackRate] as? Double ?? 0
    center.playbackState = info == nil ? .stopped : (rate > 0 ? .playing : .paused)
    #endif
  }, listen: { handle in
    let center = MPRemoteCommandCenter.shared()
    let commands: [(MPRemoteCommand, Bool?)] = [
      (center.playCommand, true), (center.pauseCommand, false), (center.togglePlayPauseCommand, nil),
    ]
    let targets = commands.map { command, playing in
      (command, command.addTarget { _ in handle(playing) ? .success : .commandFailed })
    }
    return { for (command, target) in targets { command.removeTarget(target) } }
  })

  private let publish: ([String: Any]?) -> Void
  private let listen: (@escaping Handler) -> () -> Void
  private var remove: (() -> Void)?
  private var owner: Double?
  private var metadata: LockScreenMetadata?
  private(set) var token: UUID?

  init(publish: @escaping ([String: Any]?) -> Void,
       listen: @escaping (@escaping Handler) -> () -> Void) {
    self.publish = publish
    self.listen = listen
  }

  func claim(_ id: Double, _ metadata: LockScreenMetadata, handle: @escaping @Sendable (UUID, Bool?) -> Bool) {
    self.metadata = metadata
    guard owner != id else { return }
    remove?()
    let token = UUID()
    self.token = token
    owner = id
    remove = listen { handle(token, $0) }
  }

  func update(_ status: PlaybackUpdate, speed: Double) {
    guard owner == status.sourceId, let metadata else { return }
    var info: [String: Any] = [
      MPMediaItemPropertyTitle: metadata.title,
      MPMediaItemPropertyArtist: metadata.artist,
      MPNowPlayingInfoPropertyElapsedPlaybackTime: status.position,
      MPNowPlayingInfoPropertyPlaybackRate: status.playing ? speed : 0.0,
      MPNowPlayingInfoPropertyDefaultPlaybackRate: speed,
    ]
    if status.duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = status.duration }
    publish(info)
  }

  func clear(_ id: Double) {
    guard owner == id else { return }
    owner = nil
    token = nil
    metadata = nil
    remove?()
    remove = nil
    publish(nil)
  }
}
