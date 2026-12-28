import type { Int, NativeModule, Unsubscribe } from "@bake-native/core";

/** Whether this application may capture audio in the foreground. */
export interface VoicePermission {
  granted: boolean;
  canAskAgain: boolean;
}

/** AAC recording configuration, in Hz, channels, and bits per second. */
export interface VoiceFormat {
  sampleRate: Int;
  channels: Int;
  bitRate: Int;
}

/** One available microphone. */
export interface VoiceInputDevice {
  uid: string;
  name: string;
  kind: string;
}

/** Progress in milliseconds and dBFS, or a terminal interruption. */
export interface VoiceProgress {
  id: string;
  durationMillis: Int;
  metering?: number;
  error?: string;
}

/** A foreground recording owned by one composer at a time. */
export interface VoiceCapture extends NativeModule {
  /** Only an explicit request may present a permission prompt. */
  permission(request: boolean): Promise<VoicePermission>;
  /** Prepare private temporary storage and list eligible microphones. */
  prepare(id: string, format: VoiceFormat): Promise<VoiceInputDevice[]>;
  /** Pick an input before recording. */
  selectInput(id: string, uid: string): Promise<void>;
  /** Start or resume. */
  start(id: string): void;
  /** Suspend capture. */
  pause(id: string): void;
  /** Stop and export a complete M4A to a new file in the app cache. */
  finish(id: string, uri: string): Promise<void>;
  /** Stop and discard unexported data for this id only. */
  discard(id: string): void;
  /** Subscribe to progress and interruptions. */
  onProgress(listener: (progress: VoiceProgress) => void): Unsubscribe;
}

declare module "@bake-native/core" {
  interface NativeModules {
    VoiceCapture: VoiceCapture;
  }
}
