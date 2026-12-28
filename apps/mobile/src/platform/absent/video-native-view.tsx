import { NativeModuleRegistry } from "@bake-native/core";
import { defineCustomView, type ViewProps } from "@bake-native/react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { VideoPlayer as NativeVideoPlayerModule } from "../../../native/video-player/VideoPlayer.native";
import { videoSurface, type VideoControlEvent, type VideoSurfaceProps } from "../video-surface";
import {
  NativeVideoPlayer,
  createNativeVideoAdapter,
  type VideoPlayerEvents,
  type VideoPlayerStatus,
  type VideoSource,
  type VideoThumbnail,
} from "./video-native-adapter";

export type { VideoPlayerEvents, VideoPlayerStatus, VideoSource, VideoThumbnail };

const NativeVideoSurface = defineCustomView<VideoSurfaceProps>(videoSurface);

const nativeVideoAdapter = createNativeVideoAdapter(() =>
  NativeModuleRegistry.get<NativeVideoPlayerModule>("VideoPlayer"),
);

export type VideoPlayer = NativeVideoPlayer;

export const createVideoPlayer = (source: VideoSource): VideoPlayer =>
  nativeVideoAdapter.createPlayer(source);

export function useVideoPlayer(
  source: VideoSource,
  setup?: (player: VideoPlayer) => void,
): VideoPlayer {
  const [player] = useState(() => {
    // Defer native handle creation until commit so StrictMode's discarded init never leaks a track.
    const created = nativeVideoAdapter.createPlayer(source, { lazy: true });
    setup?.(created);
    return created;
  });

  // Survive StrictMode's synchronous double-mount while releasing on real unmount.
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ties native MediaPlayer handle allocation and release to component mount
  useEffect(() => {
    mountedRef.current = true;
    player.ensureHandle();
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

export function VideoView({
  player,
  surfaceType: _surfaceType,
  nativeControls = true,
  contentFit = "contain",
  fullscreenOptions,
  allowsPictureInPicture: _allowsPictureInPicture,
  onFullscreenEnter,
  onFullscreenExit,
  ...viewProps
}: VideoViewProps) {
  // A handle is immutable once allocated. Subscribe only after React commits the view.
  const subscribe = useCallback(() => {
    player.ensureHandle();
    return () => {};
  }, [player]);
  const surfacePlayerId = useSyncExternalStore(
    subscribe,
    () => player.id,
    () => 0,
  );

  const handleControlAction = (event: VideoControlEvent) => {
    switch (event.action) {
      case "play":
        player.play();
        break;
      case "pause":
        player.pause();
        break;
      case "seek":
        if (event.positionSec !== undefined) {
          player.seek(event.positionSec);
        }
        break;
      case "fullscreenEnter":
        onFullscreenEnter?.();
        break;
      case "fullscreenExit":
        onFullscreenExit?.();
        break;
    }
  };

  return (
    <NativeVideoSurface
      {...viewProps}
      playerId={surfacePlayerId}
      contentFit={contentFit}
      nativeControls={nativeControls}
      fullscreenEnabled={fullscreenOptions?.enable !== false}
      onControlAction={handleControlAction}
    />
  );
}
