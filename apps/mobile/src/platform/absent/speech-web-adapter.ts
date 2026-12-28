import { NotInThisVersionError } from "./errors";
import type { SpeechOptions, Voice } from "./speech";

export interface WebSpeechVoice {
  readonly voiceURI: string;
  readonly name: string;
  readonly lang: string;
  readonly localService?: boolean;
}

export interface WebSpeechBoundaryEvent {
  readonly charIndex: number;
  readonly name?: string;
}

export interface WebSpeechErrorEvent {
  readonly error?: string;
  readonly message?: string;
}

export interface WebSpeechUtteranceRequest {
  readonly text: string;
  readonly voice?: WebSpeechVoice;
  readonly lang?: string;
  readonly rate?: number;
}

export interface WebSpeechUtteranceListeners {
  readonly onBoundary: (event: WebSpeechBoundaryEvent) => void;
  readonly onEnd: () => void;
  readonly onError: (event: WebSpeechErrorEvent) => void;
}

export interface WebSpeechHost {
  getVoices(): ReadonlyArray<WebSpeechVoice>;
  subscribeVoicesChanged?(listener: () => void): () => void;
  speak(
    request: WebSpeechUtteranceRequest,
    listeners: WebSpeechUtteranceListeners,
  ): { readonly detach: () => void };
  cancel(): void;
  pause(): void;
  resume(): void;
}

export interface WebSpeechEnvironment {
  readonly getHost: () => WebSpeechHost | null;
  readonly voiceLoadTimeoutMs?: number;
  readonly setTimer?: (callback: () => void, ms: number) => () => void;
}

export interface WebSpeechAdapter {
  readonly speak: (text: string, options?: SpeechOptions) => void;
  readonly resume: () => Promise<void>;
  readonly pause: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly getAvailableVoicesAsync: () => Promise<Array<Voice>>;
}

const DEFAULT_VOICE_LOAD_TIMEOUT_MS = 250;
const MIN_SPEECH_RATE = 0.1;
const MAX_SPEECH_RATE = 10;

export function mapWebSpeechVoice(voice: WebSpeechVoice): Voice {
  return {
    identifier: voice.voiceURI || voice.name,
    name: voice.name || voice.voiceURI,
    language: voice.lang,
    // localService describes where synthesis runs. Browsers expose no quality tier.
    quality: "Default",
  };
}

export function selectWebSpeechVoice(
  voices: ReadonlyArray<WebSpeechVoice>,
  requestedVoice?: string,
): WebSpeechVoice | null {
  if (!requestedVoice) return null;
  return (
    voices.find((voice) => voice.voiceURI === requestedVoice) ??
    voices.find((voice) => voice.name === requestedVoice) ??
    null
  );
}

export function normalizeSpeechRate(rate?: number): number | undefined {
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return undefined;
  return Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, rate));
}

export function normalizeBoundaryOffset(
  event: WebSpeechBoundaryEvent,
  textLength: number,
): number | null {
  if (event.name && event.name !== "word") return null;
  if (!Number.isFinite(event.charIndex)) return null;
  const max = Math.max(0, textLength);
  return Math.min(max, Math.max(0, Math.trunc(event.charIndex)));
}

export function isCancellationErrorCode(code: string | undefined): boolean {
  return code === "canceled" || code === "interrupted";
}

function dedupeAndMapVoices(voices: ReadonlyArray<WebSpeechVoice>): Array<Voice> {
  const seen = new Set<string>();
  const mapped: Array<Voice> = [];
  for (const voice of voices) {
    if (!voice.voiceURI && !voice.name) continue;
    const entry = mapWebSpeechVoice(voice);
    if (seen.has(entry.identifier)) continue;
    seen.add(entry.identifier);
    mapped.push(entry);
  }
  return mapped;
}

function safeGetVoices(host: WebSpeechHost): ReadonlyArray<WebSpeechVoice> {
  try {
    return host.getVoices();
  } catch {
    return [];
  }
}

function formatSpeechError(event: WebSpeechErrorEvent | undefined): Error {
  const code = event?.error?.trim();
  const detail = event?.message?.trim();
  if (detail) return new Error(detail);
  if (code) return new Error(`Speech synthesis failed (${code}).`);
  return new Error("The system voice could not read this response.");
}

function toError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

function defaultSetTimer(callback: () => void, ms: number): () => void {
  const id = setTimeout(callback, ms);
  return () => clearTimeout(id);
}

interface ActiveUtterance {
  readonly generation: number;
  readonly options: SpeechOptions | undefined;
  readonly hasHostUtterance: boolean;
  detach: (() => void) | null;
  settled: boolean;
}

type UtteranceOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "stopped" }
  | { readonly kind: "error"; readonly error: Error };

/**
 * Pure, dependency-injected adapter mapping `expo-speech`'s surface onto the W3C Web Speech API.
 */
export function createWebSpeechAdapter(env: WebSpeechEnvironment): WebSpeechAdapter {
  const voiceLoadTimeoutMs = env.voiceLoadTimeoutMs ?? DEFAULT_VOICE_LOAD_TIMEOUT_MS;
  const setTimer = env.setTimer ?? defaultSetTimer;
  let generation = 0;
  let active: ActiveUtterance | null = null;
  let pausedByAdapter = false;

  const detachEntry = (entry: ActiveUtterance) => {
    const detach = entry.detach;
    entry.detach = null;
    detach?.();
  };

  const settle = (entry: ActiveUtterance, outcome: UtteranceOutcome) => {
    if (entry.settled) return;
    entry.settled = true;
    detachEntry(entry);
    if (active === entry) active = null;
    if (outcome.kind === "done") entry.options?.onDone?.();
    else if (outcome.kind === "stopped") entry.options?.onStopped?.();
    else entry.options?.onError?.(outcome.error);
  };

  const cancelActive = (host: WebSpeechHost | null) => {
    const previous = active;
    if (!previous) return;
    previous.settled = true;
    detachEntry(previous);
    active = null;
    if (previous.hasHostUtterance && host) {
      try {
        host.cancel();
      } catch {
        // Ignore host cancellation errors during cleanup.
      }
    }
    previous.options?.onStopped?.();
  };

  const speak = (text: string, options?: SpeechOptions): void => {
    const host = env.getHost();
    const current = ++generation;
    if (active) cancelActive(host);
    // onStopped can synchronously request another reading or stop this one.
    if (current !== generation) {
      options?.onStopped?.();
      return;
    }
    if (!host) {
      options?.onError?.(new NotInThisVersionError("Reading aloud"));
      return;
    }

    if (text.length === 0) {
      const entry: ActiveUtterance = {
        generation: current,
        options,
        hasHostUtterance: false,
        detach: null,
        settled: false,
      };
      active = entry;
      queueMicrotask(() => {
        if (!entry.settled && active === entry && entry.generation === generation) {
          settle(entry, { kind: "done" });
        }
      });
      return;
    }

    const voices = safeGetVoices(host);
    const matchedVoice = selectWebSpeechVoice(voices, options?.voice);
    const lang =
      options?.language && options.language !== "auto"
        ? options.language
        : matchedVoice?.lang || undefined;
    const rate = normalizeSpeechRate(options?.rate);

    const entry: ActiveUtterance = {
      generation: current,
      options,
      hasHostUtterance: true,
      detach: null,
      settled: false,
    };
    active = entry;

    const request: WebSpeechUtteranceRequest = {
      text,
      ...(matchedVoice ? { voice: matchedVoice } : {}),
      ...(lang ? { lang } : {}),
      ...(rate !== undefined ? { rate } : {}),
    };

    try {
      // Chromium can remain stuck paused after our own prior pause/cancel.
      if (pausedByAdapter) {
        pausedByAdapter = false;
        host.resume();
      }
      const handle = host.speak(request, {
        onBoundary: (event) => {
          if (entry.settled || active !== entry || entry.generation !== generation) return;
          const charIndex = normalizeBoundaryOffset(event, text.length);
          if (charIndex === null) return;
          options?.onBoundary?.({ charIndex });
        },
        onEnd: () => {
          if (entry.settled || active !== entry || entry.generation !== generation) return;
          pausedByAdapter = false;
          settle(entry, { kind: "done" });
        },
        onError: (event) => {
          if (entry.settled || active !== entry || entry.generation !== generation) return;
          pausedByAdapter = false;
          if (isCancellationErrorCode(event?.error)) {
            settle(entry, { kind: "stopped" });
          } else {
            settle(entry, { kind: "error", error: formatSpeechError(event) });
          }
        },
      });
      if (entry.settled || active !== entry) handle.detach();
      else entry.detach = handle.detach;
    } catch (error) {
      settle(entry, { kind: "error", error: toError(error) });
    }
  };

  const pause = async (): Promise<void> => {
    const host = env.getHost();
    if (!host || !active || active.settled || !active.hasHostUtterance) return;
    pausedByAdapter = true;
    host.pause();
  };

  const resume = async (): Promise<void> => {
    const host = env.getHost();
    if (!host) throw new NotInThisVersionError("Reading aloud");
    if (!active || active.settled || !active.hasHostUtterance) return;
    pausedByAdapter = false;
    host.resume();
  };

  const stop = async (): Promise<void> => {
    generation++;
    if (!active) return;
    cancelActive(env.getHost());
  };

  const getAvailableVoicesAsync = async (): Promise<Array<Voice>> => {
    const host = env.getHost();
    if (!host) return [];
    const immediate = safeGetVoices(host);
    if (immediate.length > 0) return dedupeAndMapVoices(immediate);
    if (typeof host.subscribeVoicesChanged !== "function") return [];
    return new Promise<Array<Voice>>((resolve) => {
      let resolved = false;
      let unsubscribe: (() => void) | null = null;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        cancelTimer();
        unsubscribe?.();
        unsubscribe = null;
        resolve(dedupeAndMapVoices(safeGetVoices(host)));
      };
      const cancelTimer = setTimer(finish, voiceLoadTimeoutMs);
      unsubscribe = host.subscribeVoicesChanged!(finish);
    });
  };

  return { speak, resume, pause, stop, getAvailableVoicesAsync };
}
