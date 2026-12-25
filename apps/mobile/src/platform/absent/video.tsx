import type { ViewProps } from "@bake-native/react";
import { useState } from "react";

import { AbsentPart } from "./AbsentPart";
import { absent, NO_SUBSCRIPTION } from "./errors";

export type VideoThumbnail = { readonly width: number; readonly height: number };
export class VideoPlayer {
  readonly status: "idle" | "loading" | "readyToPlay" | "error" = "error";
  readonly playing = false;
  readonly duration = 0;
  currentTime = 0;
  muted = false;
  loop = false;
  [option: string]: any;
  play(): void {}
  pause(): void {}
  release(): void {}
  replaceAsync = async (_source: unknown): Promise<void> => {};
  generateThumbnailsAsync: (...a: Array<any>) => Promise<Array<VideoThumbnail>> = absent("Video");
  addListener(_name: string, _listener: (event: any) => void) {
    return NO_SUBSCRIPTION;
  }
}
export const createVideoPlayer = (_source: unknown) => new VideoPlayer();
export function useVideoPlayer(_source: unknown, setup?: (player: VideoPlayer) => void) {
  const [player] = useState(() => {
    const created = new VideoPlayer();
    setup?.(created);
    return created;
  });
  return player;
}
export function VideoView(_props: ViewProps & { readonly [prop: string]: any }) {
  return <AbsentPart name="Video" />;
}
