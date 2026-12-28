import type {
  SystemSpeech,
  SystemSpeechEvent,
  SystemSpeechSpeakOptions,
} from "../../../native/system-speech/SystemSpeech.native";
import { NotInThisVersionError } from "./errors";

export interface Voice {
  readonly identifier: string;
  readonly name: string;
  readonly language: string;
  readonly quality: string;
}

export interface SpeechOptions {
  readonly onError?: (error: Error) => void;
  readonly voice?: string;
  readonly language?: string;
  readonly rate?: number;
  readonly useApplicationAudioSession?: boolean;
  readonly onBoundary?: (event: { readonly charIndex: number }) => void;
  readonly onDone?: () => void;
  readonly onStopped?: () => void;
}

export interface NativeSpeechAdapter {
  readonly speak: (text: string, options?: SpeechOptions) => void;
  readonly resume: () => Promise<void>;
  readonly pause: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly getAvailableVoicesAsync: () => Promise<Array<Voice>>;
}

const MIN_SPEECH_RATE = 0.1;
const MAX_SPEECH_RATE = 10;

export function normalizeNativeSpeechRate(rate?: number): number | undefined {
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return undefined;
  return Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, rate));
}

export function clampBoundaryOffset(
  charIndex: number | undefined,
  textLength: number,
): number | null {
  if (charIndex === undefined || !Number.isFinite(charIndex)) return null;
  const max = Math.max(0, textLength);
  return Math.min(max, Math.max(0, Math.trunc(charIndex)));
}

function toError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

interface ActiveUtterance {
  readonly utteranceId: string;
  readonly textLength: number;
  readonly options: SpeechOptions | undefined;
  settled: boolean;
}

type UtteranceOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "stopped" }
  | { readonly kind: "error"; readonly error: Error };

/**
 * Pure, dependency-injected adapter bridging `platform/absent/speech`'s contract onto the
 * portable `SystemSpeech` native module.
 */
export function createNativeSpeechAdapter(
  getNative: () => SystemSpeech | null,
  pauseMode: "cancel" | "suspend" = "cancel",
): NativeSpeechAdapter {
  let nextId = 0;
  let active: ActiveUtterance | null = null;
  let unsubscribe: (() => void) | null = null;
  let subscribedNative: SystemSpeech | null = null;

  const detachSubscription = () => {
    const release = unsubscribe;
    unsubscribe = null;
    subscribedNative = null;
    release?.();
  };

  const settle = (entry: ActiveUtterance, outcome: UtteranceOutcome) => {
    if (entry.settled) return;
    entry.settled = true;
    if (active === entry) {
      active = null;
      detachSubscription();
    }
    if (outcome.kind === "done") entry.options?.onDone?.();
    else if (outcome.kind === "stopped") entry.options?.onStopped?.();
    else entry.options?.onError?.(outcome.error);
  };

  const handleEvent = (event: SystemSpeechEvent) => {
    const current = active;
    if (!current || current.settled || event.utteranceId !== current.utteranceId) return;
    if (event.kind === "boundary") {
      const charIndex = clampBoundaryOffset(event.charIndex, current.textLength);
      if (charIndex !== null) current.options?.onBoundary?.({ charIndex });
      return;
    }
    if (event.kind === "done") {
      settle(current, { kind: "done" });
    } else if (event.kind === "stopped") {
      settle(current, { kind: "stopped" });
    } else if (event.kind === "error") {
      settle(current, {
        kind: "error",
        error: new Error(event.error?.trim() || "The system voice could not read this response."),
      });
    }
  };

  const ensureSubscribed = (native: SystemSpeech) => {
    if (unsubscribe && subscribedNative === native) return;
    detachSubscription();
    subscribedNative = native;
    unsubscribe = native.onEvent(handleEvent);
  };

  const cancelActive = (native: SystemSpeech | null, method: "stop" | "pause") => {
    const previous = active;
    if (!previous || previous.settled) return;
    previous.settled = true;
    active = null;
    detachSubscription();
    if (native) {
      if (method === "pause") native.pause();
      else native.stop();
    }
    previous.options?.onStopped?.();
  };

  const speak = (text: string, options?: SpeechOptions): void => {
    const native = getNative();
    const generationBeforeCancel = nextId;
    if (active) {
      cancelActive(native, "stop");
      // If previous onStopped() reentrantly started newer speech, do not overwrite it.
      if (active !== null || nextId !== generationBeforeCancel) {
        options?.onStopped?.();
        return;
      }
    }
    if (!native) {
      detachSubscription();
      options?.onError?.(new NotInThisVersionError("Reading aloud"));
      return;
    }

    const utteranceId = `speech-${++nextId}`;
    const entry: ActiveUtterance = {
      utteranceId,
      textLength: text.length,
      options,
      settled: false,
    };
    active = entry;

    const rate = normalizeNativeSpeechRate(options?.rate);
    const nativeOptions: SystemSpeechSpeakOptions = {
      utteranceId,
      ...(options?.voice ? { voice: options.voice } : {}),
      ...(options?.language && options.language !== "auto" ? { language: options.language } : {}),
      ...(rate !== undefined ? { rate } : {}),
      ...(options?.useApplicationAudioSession !== undefined
        ? { useApplicationAudioSession: options.useApplicationAudioSession }
        : {}),
    };

    try {
      ensureSubscribed(native);
      native.speak(text, nativeOptions);
    } catch (error) {
      settle(entry, { kind: "error", error: toError(error) });
    }
  };

  const pause = async (): Promise<void> => {
    if (!active) return;
    if (pauseMode === "suspend") getNative()?.pause();
    else cancelActive(getNative(), "pause");
  };

  const resume = async (): Promise<void> => {
    const native = getNative();
    if (!native) throw new NotInThisVersionError("Reading aloud");
    if (!active || active.settled) return;
    native.resume();
  };

  const stop = async (): Promise<void> => {
    if (!active) return;
    cancelActive(getNative(), "stop");
  };

  const getAvailableVoicesAsync = async (): Promise<Array<Voice>> => {
    const native = getNative();
    if (!native) return [];
    const raw = await native.getVoices();
    const seen = new Set<string>();
    const voices: Array<Voice> = [];
    for (const voice of raw) {
      if (!voice.identifier || seen.has(voice.identifier)) continue;
      seen.add(voice.identifier);
      voices.push({
        identifier: voice.identifier,
        name: voice.name || voice.identifier,
        language: voice.language,
        quality: voice.quality || "Default",
      });
    }
    return voices;
  };

  return { speak, resume, pause, stop, getAvailableVoicesAsync };
}
