// VideoPlayer: Android MediaPlayer + MediaMetadataRetriever bridge for inline/fullscreen video
// playback and display-oriented thumbnails. Optional per target: resolve with
// `NativeModuleRegistry.get("VideoPlayer")`.
import type { Int, NativeModule, Unsubscribe } from "@bake-native/core";

/** Playback properties pushed to an active native video player. */
export interface VideoPlaybackOptions {
  muted?: boolean;
  looping?: boolean;
  volume?: number;
  playbackRate?: number;
  preservesPitch?: boolean;
}

/** One display-oriented video thumbnail saved into the app cache directory. */
export interface VideoThumbnailResult {
  uri: string;
  width: Int;
  height: Int;
}

/** Event kinds emitted on the multiplexed native video event stream. */
export type VideoPlayerEventKind =
  | "status"
  | "playing"
  | "requested"
  | "source"
  | "ended"
  | "progress"
  | "size";

/** Multiplexed event emitted for one native video player handle. */
export interface VideoPlayerEvent {
  playerId: Int;
  kind: VideoPlayerEventKind;
  status?: string;
  active?: boolean;
  uri?: string;
  currentTime?: number;
  duration?: number;
  width?: Int;
  height?: Int;
}

/** Native progressive video playback and thumbnail extraction. */
export interface VideoPlayer extends NativeModule {
  /** Allocates a fresh native player handle. */
  create(): Int;
  /** Loads an http(s), file, or content URI into `playerId`. */
  load(playerId: Int, uri: string): Promise<void>;
  /** Clears the current source on `playerId` and resets to idle. */
  clear(playerId: Int): void;
  /** Starts or resumes playback on `playerId`. */
  play(playerId: Int): void;
  /** Pauses playback on `playerId`. */
  pause(playerId: Int): void;
  /** Seeks `playerId` to `seconds`. */
  seek(playerId: Int, seconds: number): void;
  /** Updates mute, loop, volume, rate, and pitch preservation on `playerId`. */
  configure(playerId: Int, options: VideoPlaybackOptions): void;
  /** Disposes `playerId` and releases its MediaPlayer and audio focus. */
  release(playerId: Int): void;
  /** Extracts one display-oriented JPEG frame into the app cache without touching audio focus. */
  thumbnail(uri: string, timeSec: number, maxEdge: Int): Promise<VideoThumbnailResult>;
  /** Subscribes to lifecycle, playback, size, and progress events across players. */
  onEvent(listener: (event: VideoPlayerEvent) => void): Unsubscribe;
}

declare module "@bake-native/core" {
  interface NativeModules {
    VideoPlayer: VideoPlayer;
  }
}
