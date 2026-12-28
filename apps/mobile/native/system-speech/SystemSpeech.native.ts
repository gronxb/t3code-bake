// SystemSpeech: portable native text-to-speech bridge (Android TextToSpeech; reusable on iOS/macOS
// AVSpeechSynthesizer). Optional per target: resolve with `NativeModuleRegistry.get("SystemSpeech")`.
import type { Int, NativeModule, Unsubscribe } from "@bake-native/core";

/** An installed OS text-to-speech voice. */
export interface SystemSpeechVoice {
  identifier: string;
  name: string;
  language: string;
  quality: string;
}

/** Options for speaking a single utterance. */
export interface SystemSpeechSpeakOptions {
  /** Monotonic identifier assigned by JS to correlate events and ignore stale callbacks. */
  utteranceId: string;
  voice?: string;
  language?: string;
  rate?: number;
  /** Audio-session hint used on Apple platforms (ignored on Android). */
  useApplicationAudioSession?: boolean;
}

/** Lifecycle and word-boundary event kinds emitted for an utterance. */
export type SystemSpeechEventKind = "start" | "boundary" | "done" | "stopped" | "error";

/** Utterance lifecycle and word-boundary update emitted by the native TTS engine. */
export interface SystemSpeechEvent {
  utteranceId: string;
  kind: SystemSpeechEventKind;
  /** UTF-16 character offset in the original spoken text (present for `boundary`). */
  charIndex?: Int;
  /** Human-readable error message (present for `error`). */
  error?: string;
}

/** Android resumes at the last reported word. Apple keeps the paused utterance. */
export interface SystemSpeech extends NativeModule {
  /** Starts speaking `text`, canceling any prior utterance owned by this module. */
  speak(text: string, options: SystemSpeechSpeakOptions): void;
  /** Pauses active speech where supported (or stops active speech on Android). */
  pause(): void;
  /** Resumes paused speech where supported (no-op when unsupported or idle). */
  resume(): void;
  /** Stops any active speech owned by this module. */
  stop(): void;
  /** Lists installed voices from the native TTS engine. */
  getVoices(): Promise<SystemSpeechVoice[]>;
  /** Subscribes to utterance lifecycle and boundary events. */
  onEvent(listener: (event: SystemSpeechEvent) => void): Unsubscribe;
}

declare module "@bake-native/core" {
  interface NativeModules {
    SystemSpeech: SystemSpeech;
  }
}
