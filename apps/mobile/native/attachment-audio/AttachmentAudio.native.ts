import { NativeModuleRegistry, type NativeModule, type Unsubscribe } from "@bake-native/core";

export interface LockScreenMetadata {
  title: string;
  artist: string;
}

export interface RemotePlaybackCommand {
  sourceId: number;
  playing: boolean;
}

export interface PlaybackUpdate {
  sourceId: number;
  revision: number;
  playing: boolean;
  prepared: boolean;
  buffering: boolean;
  finished: boolean;
  failed: boolean;
  interrupted: boolean;
  position: number;
  duration: number;
  completedSeek: number;
}

/** Each source has its own identity, including replacements at the same URI. */
export interface AttachmentAudio extends NativeModule {
  load(uri: string, intervalMs: number): number;
  play(sourceId: number, speed: number, revision: number): void;
  pause(sourceId: number, revision: number): void;
  rate(sourceId: number, speed: number): void;
  seek(sourceId: number, seconds: number, revision: number): void;
  dispose(sourceId: number): void;
  lockScreen(sourceId: number, active: boolean, metadata: LockScreenMetadata): void;
  onRemote(listener: (command: RemotePlaybackCommand) => void): Unsubscribe;
  onStatus(listener: (update: PlaybackUpdate) => void): Unsubscribe;
}

export const AttachmentAudio =
  /* @__PURE__ */ NativeModuleRegistry.getEnforcing<AttachmentAudio>("AttachmentAudio");

declare module "@bake-native/core" {
  interface NativeModules {
    AttachmentAudio: AttachmentAudio;
  }
}
