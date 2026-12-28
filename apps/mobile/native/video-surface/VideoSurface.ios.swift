import AVKit
import BakeNativeKit
import UIKit

@MainActor
public final class VideoSurfaceView: UIView, BakeNativeCustomView, @preconcurrency AVPlayerViewControllerDelegate {
  private struct Props: Decodable, Equatable {
    let playerId: Int
    let contentFit: String?
    let nativeControls: Bool?
    let fullscreenEnabled: Bool?

    var gravity: AVLayerVideoGravity {
      switch contentFit {
      case "cover": return .resizeAspectFill
      case "fill": return .resize
      default: return .resizeAspect
      }
    }
  }

  public var onCustomEvent: (@MainActor @Sendable (String, String?) -> Void)?
  private var props: Props?
  private var controller: AVPlayerViewController?
  private var inline: InlineVideo?
  private weak var track: VideoTrack?
  private var fullscreen = false

  public func applyCustomPayload(_ payload: String) {
    let next = try? JSONDecoder().decode(Props.self, from: Data(payload.utf8))
    guard next != props else { return }
    if next?.playerId != props?.playerId || next?.fullscreenEnabled != props?.fullscreenEnabled {
      detach()
    }
    props = next
    attach()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    let center = NotificationCenter.default
    center.removeObserver(self, name: VideoTrack.changed, object: nil)
    guard window != nil else { detach(); return }
    center.addObserver(self, selector: #selector(trackChanged), name: VideoTrack.changed, object: nil)
    attach()
  }

  @objc private func trackChanged(_ notification: Notification) {
    if let id = notification.object as? Int, id == props?.playerId { attach() }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if controller == nil && inline == nil { attach() }
    if !fullscreen { controller?.view.frame = bounds }
    inline?.frame = bounds
  }

  private func attach() {
    guard window != nil, let props, let current = VideoTrack.find(props.playerId) else {
      detach()
      return
    }
    if track !== current { detach() }
    track = current
    let controls = props.nativeControls ?? true
    if props.fullscreenEnabled == false {
      // AVKit cannot hide only its fullscreen control. Keep this player strictly inline.
      if inline == nil {
        let view = InlineVideo(track: current)
        inline = view
        view.frame = bounds
        addSubview(view)
      }
      inline?.configure(gravity: props.gravity, controls: controls)
      return
    }
    if controller == nil {
      var owner: UIResponder? = next
      while let node = owner, !(node is UIViewController) { owner = node.next }
      guard let parent = owner as? UIViewController else { return }
      let child = AVPlayerViewController()
      controller = child
      child.delegate = self
      child.allowsPictureInPicturePlayback = false
      child.updatesNowPlayingInfoCenter = false
      child.player = current.player
      child.showsPlaybackControls = controls
      parent.addChild(child)
      child.view.frame = bounds
      addSubview(child.view)
      child.didMove(toParent: parent)
    }
    controller?.videoGravity = props.gravity
    controller?.showsPlaybackControls = controls
  }

  private func detach() {
    inline?.stop()
    inline?.removeFromSuperview()
    inline = nil
    track = nil
    guard let child = controller else { return }
    controller = nil
    child.delegate = nil
    child.player = nil
    child.willMove(toParent: nil)
    child.view.removeFromSuperview()
    child.removeFromParent()
    setFullscreen(false)
  }

  private func setFullscreen(_ value: Bool) {
    guard fullscreen != value else { return }
    fullscreen = value
    onCustomEvent?("controlAction", value ? #"{"action":"fullscreenEnter"}"# : #"{"action":"fullscreenExit"}"#)
    if !value { setNeedsLayout() }
  }

  public func playerViewController(_ playerViewController: AVPlayerViewController,
                                  willBeginFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
    guard controller === playerViewController else { return }
    setFullscreen(true)
    coordinator.animate(alongsideTransition: nil) { [weak self, weak playerViewController] context in
      guard let self, let playerViewController, self.controller === playerViewController else { return }
      if context.isCancelled { self.setFullscreen(false) }
    }
  }

  public func playerViewController(_ playerViewController: AVPlayerViewController,
                                  willEndFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
    guard controller === playerViewController else { return }
    let queued = coordinator.animate(alongsideTransition: nil) { [weak self, weak playerViewController] context in
      guard let self, let playerViewController, self.controller === playerViewController else { return }
      if !context.isCancelled { self.setFullscreen(false) }
    }
    if !queued { setFullscreen(false) }
  }
}

private final class InlineVideo: UIView {
  override class var layerClass: AnyClass { AVPlayerLayer.self }
  private let track: VideoTrack
  private let button = UIButton(type: .system)
  private let slider = UISlider()
  private var clock: Any?

  init(track: VideoTrack) {
    self.track = track
    super.init(frame: .zero)
    (layer as? AVPlayerLayer)?.player = track.player
    button.addTarget(self, action: #selector(toggle), for: .touchUpInside)
    slider.addTarget(self, action: #selector(seek), for: .valueChanged)
    slider.isContinuous = false
    slider.accessibilityLabel = "Playback position"
    button.tintColor = .white
    addSubview(button)
    addSubview(slider)
    refresh()
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    button.frame = CGRect(x: 0, y: bounds.maxY - 44, width: 44, height: 44)
    slider.frame = CGRect(x: 48, y: bounds.maxY - 44, width: max(0, bounds.width - 60), height: 44)
  }

  func configure(gravity: AVLayerVideoGravity, controls: Bool) {
    (layer as? AVPlayerLayer)?.videoGravity = gravity
    button.isHidden = !controls
    slider.isHidden = !controls
    if !controls, let clock {
      track.player.removeTimeObserver(clock)
      self.clock = nil
    }
    if controls && clock == nil {
      clock = track.player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.refresh() }
      }
    }
  }

  func stop() {
    if let clock { track.player.removeTimeObserver(clock) }
    clock = nil
    (layer as? AVPlayerLayer)?.player = nil
  }

  @objc private func toggle() {
    if track.player.timeControlStatus == .paused { track.play() } else { track.pause() }
    refresh()
  }

  @objc private func seek() {
    if let duration = track.player.currentItem?.duration.seconds, duration.isFinite {
      track.seek(duration * Double(slider.value))
    }
  }

  private func refresh() {
    let paused = track.player.timeControlStatus == .paused
    button.setImage(UIImage(systemName: paused ? "play.fill" : "pause.fill"), for: .normal)
    button.accessibilityLabel = paused ? "Play" : "Pause"
    let duration = track.player.currentItem?.duration.seconds ?? 0
    slider.isEnabled = duration.isFinite && duration > 0
    if !slider.isTracking {
      let position = VideoInput.position(track.player.currentTime().seconds, duration: duration)
      slider.value = slider.isEnabled ? Float(position / duration) : 0
    }
  }
}
