import type { ViewProps } from "@bake-native/react";
import { useState } from "react";

import { AbsentPart } from "./AbsentPart";
import { absent, NO_SUBSCRIPTION } from "./errors";

export type VideoThumbnail = { readonly width: number; readonly height: number };
type VideoPlayerStatus = "idle" | "loading" | "readyToPlay" | "error";
export type VideoSource =
  | string
  | { readonly uri: string; readonly contentType?: "auto" | "progressive" | "hls" | "dash" }
  | null;
interface VideoPlayerEvents {
  readonly playingChange: { readonly isPlaying: boolean };
  readonly playbackRequestedChange: { readonly isPlaybackRequested: boolean };
  readonly statusChange: { readonly status: VideoPlayerStatus };
  readonly sourceChange: { readonly source: VideoSource };
  readonly playToEnd: void;
}
export class VideoPlayer {
  readonly status: VideoPlayerStatus = "error";
  readonly playing = false;
  readonly duration = 0;
  currentTime = 0;
  muted = false;
  loop = false;
  volume = 1;
  playbackRate = 1;
  preservesPitch = true;
  staysActiveInBackground = false;
  timeUpdateEventInterval = 0;
  bufferOptions: { readonly preferredForwardBufferDuration?: number } = {};
  play(): void {}
  pause(): void {}
  release(): void {}
  replaceAsync: (source: VideoSource) => Promise<void> = absent("Video");
  generateThumbnailsAsync: (
    times: ReadonlyArray<number>,
    options?: { readonly maxWidth?: number; readonly maxHeight?: number },
  ) => Promise<Array<VideoThumbnail>> = absent("Video");
  addListener<Name extends keyof VideoPlayerEvents>(
    _name: Name,
    _listener: (event: VideoPlayerEvents[Name]) => void,
  ) {
    return NO_SUBSCRIPTION;
  }
}
export const createVideoPlayer = (_source: VideoSource) => new VideoPlayer();
export function useVideoPlayer(_source: VideoSource, setup?: (player: VideoPlayer) => void) {
  const [player] = useState(() => {
    const created = new VideoPlayer();
    setup?.(created);
    return created;
  });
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
export function VideoView(_props: VideoViewProps) {
  return <AbsentPart name="Video" />;
}
