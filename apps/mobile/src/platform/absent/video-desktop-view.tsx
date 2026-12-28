import { NativeModuleRegistry, hasNative } from "@bake-native/core";
import { Slider, defineCustomView, type ViewProps } from "@bake-native/react";
import { useGT } from "gt-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import type { VideoPlayer as NativeVideoPlayerModule } from "../../../native/video-player/VideoPlayer.native";
import {
  IconArrowsDiagonal2,
  IconArrowsMinimize,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconRefresh,
} from "../tabler-icons.generated";
import { videoSurface, type VideoSurfaceProps } from "../video-surface";
import { Modal, Pressable, Text, View } from "../views";
import { AbsentPart } from "./AbsentPart";
import {
  NativeVideoPlayer,
  createNativeVideoAdapter,
  type VideoPlayerEvents,
  type VideoPlayerStatus,
  type VideoProgressSnapshot,
  type VideoSource,
  type VideoThumbnail,
  type VideoTransportSnapshot,
} from "./video-native-adapter";

export type { VideoPlayerEvents, VideoPlayerStatus, VideoSource, VideoThumbnail };

const DESKTOP_SURFACE_CAPABILITY = "VideoPlayer.surfaceViewName";
const EMPTY_PROGRESS: VideoProgressSnapshot = { currentTime: 0, duration: 0 };
const IDLE_TRANSPORT: VideoTransportSnapshot = {
  status: "idle",
  playing: false,
  playbackRequested: false,
  ended: false,
};

const NativeVideoSurface = defineCustomView<VideoSurfaceProps>(videoSurface);

/**
 * Runtime check (never at module import) for the GPUI desktop host's optional `VideoSurface`
 * frame bridge. Older hosts without it fail closed so playback never emits audio without video.
 */
export function hasDesktopVideoSurface(): boolean {
  return getDesktopNativeVideo() !== null;
}

function getDesktopNativeVideo(): NativeVideoPlayerModule | null {
  if (!hasNative(DESKTOP_SURFACE_CAPABILITY)) return null;
  const module = NativeModuleRegistry.get<NativeVideoPlayerModule & { surfaceViewName: string }>(
    "VideoPlayer",
  );
  return module?.surfaceViewName === videoSurface.name ? module : null;
}

const desktopVideoAdapter = createNativeVideoAdapter(getDesktopNativeVideo);

export type VideoPlayer = NativeVideoPlayer;

export const createVideoPlayer = (source: VideoSource): VideoPlayer =>
  desktopVideoAdapter.createPlayer(source);

export function useVideoPlayer(
  source: VideoSource,
  setup?: (player: VideoPlayer) => void,
): VideoPlayer {
  const [player] = useState(() => {
    // Defer native handle allocation until commit so StrictMode's discarded init never leaks a track.
    const created = desktopVideoAdapter.createPlayer(source, { lazy: true });
    setup?.(created);
    return created;
  });

  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ties native desktop VideoPlayer handle lifecycle to component mount
  useEffect(() => {
    mountedRef.current = true;
    if (hasDesktopVideoSurface()) {
      player.ensureHandle();
    }
    return () => {
      mountedRef.current = false;
      player.pause();
      queueMicrotask(() => {
        if (!mountedRef.current) {
          player.release();
        }
      });
    };
  }, [player]);

  return player;
}

export function formatDesktopVideoTime(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

/** Isolated leaf component so native `progress` events never rerender `VideoView` or the surface. */
function DesktopVideoProgress(props: { readonly player: VideoPlayer; readonly disabled: boolean }) {
  const { player, disabled } = props;
  const gt = useGT();
  const subscribe = useCallback(
    (listener: () => void) => player.subscribeProgress(listener),
    [player],
  );
  const { currentTime, duration } = useSyncExternalStore(
    subscribe,
    () => player.getProgressSnapshot(),
    () => EMPTY_PROGRESS,
  );
  const sliderMax = duration > 0 ? duration : 1;
  const sliderValue = Math.min(Math.max(0, currentTime), sliderMax);
  const canSeek = !disabled && duration > 0;

  return (
    <View className="flex-1 flex-row items-center gap-2">
      <Slider
        accessibilityLabel={gt`Seek video`}
        min={0}
        max={sliderMax}
        step={0.5}
        value={sliderValue}
        disabled={!canSeek}
        onValueChange={(next) => player.seek(next)}
        style={{ flex: 1 }}
      />
      <Text testID="desktop-video-time" className="text-xs tabular-nums text-white/90">
        {`${formatDesktopVideoTime(currentTime)} / ${formatDesktopVideoTime(duration)}`}
      </Text>
    </View>
  );
}

/** Subscribes only to discrete transport state transitions (play/pause/ended/error). */
function DesktopVideoControls(props: {
  readonly player: VideoPlayer;
  readonly playerId: number;
  readonly fullscreenEnabled: boolean;
  readonly isFullscreen: boolean;
  readonly onToggleFullscreen: () => void;
}) {
  const { player, playerId, fullscreenEnabled, isFullscreen, onToggleFullscreen } = props;
  const gt = useGT();
  const subscribe = useCallback(
    (listener: () => void) => player.subscribeTransport(listener),
    [player],
  );
  const transport = useSyncExternalStore(
    subscribe,
    () => player.getTransportSnapshot(),
    () => IDLE_TRANSPORT,
  );

  const isActive = transport.playing || transport.playbackRequested;
  const isEnded = transport.ended && !isActive;
  const disabled = transport.status === "error" || playerId <= 0;

  const handlePrimaryPress = () => {
    if (disabled) return;
    if (isActive) {
      player.pause();
    } else if (isEnded) {
      player.seek(0);
      player.play();
    } else {
      player.play();
    }
  };

  const primaryLabel = isActive ? gt`Pause video` : isEnded ? gt`Replay video` : gt`Play video`;

  return (
    <View
      testID="desktop-video-controls"
      className="flex-row items-center gap-2 bg-black/75 px-3 py-2"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={primaryLabel}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={handlePrimaryPress}
        className="size-8 items-center justify-center rounded-md active:opacity-70"
      >
        {isActive ? (
          <IconPlayerPauseFilled color="#ffffff" size={16} />
        ) : isEnded ? (
          <IconRefresh color="#ffffff" size={16} />
        ) : (
          <IconPlayerPlayFilled color="#ffffff" size={16} />
        )}
      </Pressable>

      <DesktopVideoProgress player={player} disabled={disabled} />

      {fullscreenEnabled ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isFullscreen ? gt`Exit fullscreen` : gt`Enter fullscreen`}
          onPress={onToggleFullscreen}
          className="size-8 items-center justify-center rounded-md active:opacity-70"
        >
          {isFullscreen ? (
            <IconArrowsMinimize color="#ffffff" size={16} />
          ) : (
            <IconArrowsDiagonal2 color="#ffffff" size={16} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

function DesktopVideoStage(props: {
  readonly player: VideoPlayer;
  readonly playerId: number;
  readonly contentFit: "contain" | "cover" | "fill";
  readonly showControls: boolean;
  readonly fullscreenEnabled: boolean;
  readonly isFullscreen: boolean;
  readonly onToggleFullscreen: () => void;
}) {
  return (
    <View style={{ flex: 1, width: "100%", height: "100%", backgroundColor: "#000000" }}>
      <View style={{ flex: 1, width: "100%", height: "100%" }}>
        <NativeVideoSurface
          testID="desktop-video-surface"
          playerId={props.playerId}
          contentFit={props.contentFit}
          nativeControls={false}
          fullscreenEnabled={false}
          style={{ flex: 1, width: "100%", height: "100%" }}
        />
      </View>
      {props.showControls ? (
        <DesktopVideoControls
          player={props.player}
          playerId={props.playerId}
          fullscreenEnabled={props.fullscreenEnabled}
          isFullscreen={props.isFullscreen}
          onToggleFullscreen={props.onToggleFullscreen}
        />
      ) : null}
    </View>
  );
}

export interface VideoViewProps extends ViewProps {
  readonly player: VideoPlayer;
  readonly surfaceType?: "textureView" | "surfaceView";
  readonly nativeControls?: boolean;
  readonly contentFit?: "contain" | "cover" | "fill";
  readonly fullscreenOptions?: { readonly enable: boolean };
  readonly allowsPictureInPicture?: boolean;
  readonly onFullscreenEnter?: () => void;
  readonly onFullscreenExit?: () => void;
}

function DesktopVideoViewInner({
  player,
  surfaceType: _surfaceType,
  nativeControls = true,
  contentFit = "contain",
  fullscreenOptions,
  allowsPictureInPicture: _allowsPictureInPicture,
  onFullscreenEnter,
  onFullscreenExit,
  style,
  ...viewProps
}: VideoViewProps) {
  const subscribe = useCallback(() => {
    player.ensureHandle();
    return () => {};
  }, [player]);
  const surfacePlayerId = useSyncExternalStore(
    subscribe,
    () => player.id,
    () => 0,
  );

  const fullscreenEnabled = fullscreenOptions?.enable !== false;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const fullscreenRef = useRef(false);

  const notifyExit = useEffectEvent(() => onFullscreenExit?.());

  const enterFullscreen = () => {
    if (!fullscreenEnabled || fullscreenRef.current) return;
    fullscreenRef.current = true;
    setIsFullscreen(true);
    onFullscreenEnter?.();
  };

  const exitFullscreen = () => {
    if (!fullscreenRef.current) return;
    fullscreenRef.current = false;
    setIsFullscreen(false);
    onFullscreenExit?.();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies parent if VideoView unmounts while fullscreen modal is open
  useEffect(() => {
    return () => {
      if (fullscreenRef.current) {
        fullscreenRef.current = false;
        notifyExit();
      }
    };
  }, []);

  return (
    <View
      {...viewProps}
      style={[{ width: "100%", height: "100%", backgroundColor: "#000000" }, style]}
    >
      {isFullscreen ? (
        <Modal visible presentationStyle="fullScreen" onRequestClose={exitFullscreen}>
          <View style={{ flex: 1, width: "100%", height: "100%", backgroundColor: "#000000" }}>
            <DesktopVideoStage
              player={player}
              playerId={surfacePlayerId}
              contentFit={contentFit}
              showControls={nativeControls}
              fullscreenEnabled={fullscreenEnabled}
              isFullscreen
              onToggleFullscreen={exitFullscreen}
            />
          </View>
        </Modal>
      ) : (
        <DesktopVideoStage
          player={player}
          playerId={surfacePlayerId}
          contentFit={contentFit}
          showControls={nativeControls}
          fullscreenEnabled={fullscreenEnabled}
          isFullscreen={false}
          onToggleFullscreen={enterFullscreen}
        />
      )}
    </View>
  );
}

export function VideoView(props: VideoViewProps) {
  if (!hasDesktopVideoSurface()) {
    return <AbsentPart name="Video" />;
  }
  return <DesktopVideoViewInner {...props} />;
}
