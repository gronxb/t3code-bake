import { describe, expect, it } from "vite-plus/test";
import { spokenWordAt } from "@t3tools/shared/read-aloud";
import { NotInThisVersionError } from "./errors";
import {
  createWebSpeechAdapter,
  mapWebSpeechVoice,
  normalizeBoundaryOffset,
  normalizeSpeechRate,
  selectWebSpeechVoice,
  type WebSpeechBoundaryEvent,
  type WebSpeechErrorEvent,
  type WebSpeechHost,
  type WebSpeechUtteranceListeners,
  type WebSpeechUtteranceRequest,
  type WebSpeechVoice,
} from "./speech-web-adapter";
import * as WebSpeech from "./speech.web";

interface RecordedUtterance {
  readonly request: WebSpeechUtteranceRequest;
  readonly listeners: WebSpeechUtteranceListeners;
  detached: boolean;
}

class FakeSpeechHost implements WebSpeechHost {
  voices: Array<WebSpeechVoice> = [];
  readonly spoken: Array<RecordedUtterance> = [];
  readonly calls: Array<string> = [];
  cancelEmitsError: string | null = null;
  speakError: Error | null = null;
  private readonly voiceListeners = new Set<() => void>();

  get voiceListenerCount(): number {
    return this.voiceListeners.size;
  }

  getVoices(): ReadonlyArray<WebSpeechVoice> {
    return this.voices;
  }

  subscribeVoicesChanged(listener: () => void): () => void {
    this.voiceListeners.add(listener);
    return () => {
      this.voiceListeners.delete(listener);
    };
  }

  speak(
    request: WebSpeechUtteranceRequest,
    listeners: WebSpeechUtteranceListeners,
  ): { readonly detach: () => void } {
    this.calls.push(`speak:${request.text}`);
    if (this.speakError) throw this.speakError;
    const recorded: RecordedUtterance = { request, listeners, detached: false };
    this.spoken.push(recorded);
    return {
      detach: () => {
        recorded.detached = true;
      },
    };
  }

  cancel(): void {
    this.calls.push("cancel");
    const last = this.spoken.at(-1);
    if (this.cancelEmitsError && last) {
      // Intentionally invoke listener even if detached to verify adapter's own stale-callback guard.
      last.listeners.onError({ error: this.cancelEmitsError });
    }
  }

  pause(): void {
    this.calls.push("pause");
  }

  resume(): void {
    this.calls.push("resume");
  }

  emitVoicesChanged(nextVoices: Array<WebSpeechVoice>): void {
    this.voices = nextVoices;
    for (const listener of this.voiceListeners) listener();
  }
}

class FakeBrowserUtterance {
  text: string;
  lang = "";
  voice: WebSpeechVoice | null = null;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((event: WebSpeechErrorEvent) => void) | null = null;
  onboundary: ((event: WebSpeechBoundaryEvent) => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

class FakeBrowserSpeechSynthesis {
  voices: Array<WebSpeechVoice> = [];
  readonly spoken: Array<FakeBrowserUtterance> = [];
  readonly calls: Array<string> = [];
  private readonly listeners = new Set<() => void>();

  getVoices(): Array<WebSpeechVoice> {
    return this.voices;
  }

  speak(utterance: FakeBrowserUtterance): void {
    this.calls.push(`speak:${utterance.text}`);
    this.spoken.push(utterance);
  }

  cancel(): void {
    this.calls.push("cancel");
  }

  pause(): void {
    this.calls.push("pause");
  }

  resume(): void {
    this.calls.push("resume");
  }

  addEventListener(type: string, listener: () => void): void {
    if (type === "voiceschanged") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    if (type === "voiceschanged") this.listeners.delete(listener);
  }
}

function createHarness() {
  const host = new FakeSpeechHost();
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;
  const adapter = createWebSpeechAdapter({
    getHost: () => host,
    voiceLoadTimeoutMs: 250,
    setTimer: (callback) => {
      const id = nextTimerId++;
      timers.set(id, callback);
      return () => {
        timers.delete(id);
      };
    },
  });
  return {
    host,
    adapter,
    pendingTimerCount: () => timers.size,
    flushTimers: () => {
      const callbacks = [...timers.values()];
      timers.clear();
      for (const callback of callbacks) callback();
    },
  };
}

const VOICES: Array<WebSpeechVoice> = [
  { voiceURI: "com.apple.voice.Samantha", name: "Samantha", lang: "en-US", localService: true },
  { voiceURI: "Google US English", name: "Google US English", lang: "en-US", localService: false },
  { voiceURI: "com.apple.voice.Yuna", name: "Yuna", lang: "ko-KR", localService: true },
];

describe("speech-web-adapter pure helpers", () => {
  it("maps Web Speech voices and normalizes rates and boundary offsets", () => {
    expect(mapWebSpeechVoice(VOICES[0]!)).toEqual({
      identifier: "com.apple.voice.Samantha",
      name: "Samantha",
      language: "en-US",
      quality: "Default",
    });
    expect(mapWebSpeechVoice(VOICES[1]!)).toEqual({
      identifier: "Google US English",
      name: "Google US English",
      language: "en-US",
      quality: "Default",
    });
    expect(selectWebSpeechVoice(VOICES, "com.apple.voice.Yuna")).toBe(VOICES[2]);
    expect(selectWebSpeechVoice(VOICES, "Samantha")).toBe(VOICES[0]);
    expect(selectWebSpeechVoice(VOICES, "missing-voice")).toBeNull();
    expect(normalizeSpeechRate(undefined)).toBeUndefined();
    expect(normalizeSpeechRate(Number.NaN)).toBeUndefined();
    expect(normalizeSpeechRate(0)).toBeUndefined();
    expect(normalizeSpeechRate(0.01)).toBe(0.1);
    expect(normalizeSpeechRate(1.5)).toBe(1.5);
    expect(normalizeSpeechRate(20)).toBe(10);
    expect(normalizeBoundaryOffset({ charIndex: 4, name: "word" }, 10)).toBe(4);
    expect(normalizeBoundaryOffset({ charIndex: 4, name: "sentence" }, 10)).toBeNull();
    expect(normalizeBoundaryOffset({ charIndex: -3, name: "word" }, 10)).toBe(0);
    expect(normalizeBoundaryOffset({ charIndex: 99, name: "" }, 10)).toBe(10);
    expect(normalizeBoundaryOffset({ charIndex: Number.NaN, name: "word" }, 10)).toBeNull();
  });
});

describe("createWebSpeechAdapter", () => {
  it("fails gracefully when Web Speech APIs are unavailable", async () => {
    const adapter = createWebSpeechAdapter({ getHost: () => null });
    const errors: Array<Error> = [];
    adapter.speak("Hello", { onError: (error) => errors.push(error) });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(NotInThisVersionError);
    await expect(adapter.getAvailableVoicesAsync()).resolves.toEqual([]);
    await expect(adapter.pause()).resolves.toBeUndefined();
    await expect(adapter.stop()).resolves.toBeUndefined();
    await expect(adapter.resume()).rejects.toBeInstanceOf(NotInThisVersionError);
  });

  it("never calls cancel, pause, or resume on unrelated speech while idle", async () => {
    const { host, adapter } = createHarness();
    await adapter.stop();
    await adapter.pause();
    await adapter.resume();
    expect(host.calls).toEqual([]);

    // Empty text from idle also avoids canceling unrelated speech.
    adapter.speak("");
    await Promise.resolve();
    expect(host.calls).toEqual([]);

    // Starting fresh speech from idle does not call cancel or resume first.
    adapter.speak("Fresh");
    expect(host.calls).toEqual(["speak:Fresh"]);
    host.spoken[0]!.listeners.onEnd();

    // After natural completion (idle again), pause/resume/stop do not touch unrelated speech.
    host.calls.length = 0;
    await adapter.pause();
    await adapter.resume();
    await adapter.stop();
    expect(host.calls).toEqual([]);
  });

  it("loads voices immediately, waits for voiceschanged when initially empty, and deduplicates", async () => {
    const { host, adapter, pendingTimerCount, flushTimers } = createHarness();
    host.voices = [VOICES[0]!, VOICES[0]!, VOICES[1]!];
    await expect(adapter.getAvailableVoicesAsync()).resolves.toEqual([
      {
        identifier: "com.apple.voice.Samantha",
        name: "Samantha",
        language: "en-US",
        quality: "Default",
      },
      {
        identifier: "Google US English",
        name: "Google US English",
        language: "en-US",
        quality: "Default",
      },
    ]);
    expect(host.voiceListenerCount).toBe(0);

    host.voices = [];
    const loading = adapter.getAvailableVoicesAsync();
    expect(host.voiceListenerCount).toBe(1);
    expect(pendingTimerCount()).toBe(1);
    host.emitVoicesChanged([VOICES[2]!]);
    await expect(loading).resolves.toEqual([
      {
        identifier: "com.apple.voice.Yuna",
        name: "Yuna",
        language: "ko-KR",
        quality: "Default",
      },
    ]);
    expect(host.voiceListenerCount).toBe(0);
    expect(pendingTimerCount()).toBe(0);

    host.voices = [];
    const empty = adapter.getAvailableVoicesAsync();
    expect(host.voiceListenerCount).toBe(1);
    flushTimers();
    await expect(empty).resolves.toEqual([]);
    expect(host.voiceListenerCount).toBe(0);
  });

  it("applies voice selection, language, clamped rate, and resumes after adapter pause", async () => {
    const { host, adapter } = createHarness();
    host.voices = VOICES;

    adapter.speak("Hello world", {
      voice: "com.apple.voice.Yuna",
      rate: 1.5,
    });
    const first = host.spoken[0]!;
    expect(first.request).toEqual({
      text: "Hello world",
      voice: VOICES[2],
      lang: "ko-KR",
      rate: 1.5,
    });

    // If this adapter paused and stopped, a subsequent speak resumes Chromium's paused state.
    await adapter.pause();
    await adapter.stop();
    host.calls.length = 0;

    adapter.speak("Bonjour", {
      voice: "removed-voice",
      language: "fr-FR",
      rate: 25,
    });
    expect(host.calls).toEqual(["resume", "speak:Bonjour"]);
    expect(host.spoken[1]!.request).toEqual({
      text: "Bonjour",
      lang: "fr-FR",
      rate: 10,
    });

    // "auto" does not set lang.
    adapter.speak("Auto", { language: "auto" });
    expect(host.spoken[2]!.request).toEqual({ text: "Auto" });
  });

  it("delivers clamped word boundary offsets and supports slice-based resume like playback.ts", async () => {
    const { host, adapter } = createHarness();
    const text = "Hello brave world";
    let offset = 0;
    const words: Array<string> = [];

    adapter.speak(text, {
      onBoundary: ({ charIndex }) => {
        offset = charIndex;
        const word = spokenWordAt(text, offset);
        if (word) words.push(text.slice(word.start, word.end));
      },
    });
    const first = host.spoken[0]!;
    first.listeners.onBoundary({ charIndex: -5, name: "word" });
    first.listeners.onBoundary({ charIndex: 0, name: "sentence" });
    first.listeners.onBoundary({ charIndex: 6, name: "word" });
    first.listeners.onBoundary({ charIndex: 999, name: "word" });
    expect(words).toEqual(["Hello", "brave", "world"]);
    expect(offset).toBe(text.length);

    offset = 6;
    await adapter.stop();
    const start = offset;
    const resumedWords: Array<string> = [];
    adapter.speak(text.slice(start), {
      onBoundary: ({ charIndex }) => {
        offset = start + charIndex;
        const word = spokenWordAt(text, offset);
        if (word) resumedWords.push(text.slice(word.start, word.end));
      },
    });
    const second = host.spoken[1]!;
    second.listeners.onBoundary({ charIndex: 0, name: "word" });
    second.listeners.onBoundary({ charIndex: 6, name: "word" });
    expect(resumedWords).toEqual(["brave", "world"]);
    expect(offset).toBe(12);
  });

  it("handles cancellation, superseding speak calls, and guards stale callbacks after cancel", async () => {
    const { host, adapter } = createHarness();
    host.cancelEmitsError = "canceled";
    const events: Array<string> = [];

    adapter.speak("First reply", {
      onBoundary: ({ charIndex }) => events.push(`first:boundary:${charIndex}`),
      onDone: () => events.push("first:done"),
      onStopped: () => events.push("first:stopped"),
      onError: (error) => events.push(`first:error:${error.message}`),
    });
    const first = host.spoken[0]!;

    // Superseding with a second speak stops the first once and detaches it before cancel().
    adapter.speak("Second reply", {
      onBoundary: ({ charIndex }) => events.push(`second:boundary:${charIndex}`),
      onDone: () => events.push("second:done"),
      onStopped: () => events.push("second:stopped"),
      onError: (error) => events.push(`second:error:${error.message}`),
    });
    const second = host.spoken[1]!;

    expect(first.detached).toBe(true);
    expect(events).toEqual(["first:stopped"]);

    // Late async callbacks from the superseded utterance are ignored.
    first.listeners.onBoundary({ charIndex: 2, name: "word" });
    first.listeners.onError({ error: "synthesis-failed" });
    first.listeners.onEnd();
    expect(events).toEqual(["first:stopped"]);

    // Stop cancels the second utterance cleanly without turning browser "canceled" into onError.
    await adapter.stop();
    expect(second.detached).toBe(true);
    expect(events).toEqual(["first:stopped", "second:stopped"]);

    // Late async callbacks after stop() are also ignored.
    second.listeners.onBoundary({ charIndex: 1, name: "word" });
    second.listeners.onError({ error: "synthesis-failed" });
    second.listeners.onEnd();
    expect(events).toEqual(["first:stopped", "second:stopped"]);

    // External browser interruption triggers onStopped rather than onError.
    adapter.speak("Third reply", {
      onStopped: () => events.push("third:stopped"),
      onError: (error) => events.push(`third:error:${error.message}`),
    });
    host.spoken[2]!.listeners.onError({ error: "interrupted" });
    expect(events).toEqual(["first:stopped", "second:stopped", "third:stopped"]);
  });

  it("reports real synthesis errors and synchronous speak throws without throwing out of speak", () => {
    const { host, adapter } = createHarness();
    const events: Array<string> = [];

    adapter.speak("Failing speech", {
      onDone: () => events.push("done"),
      onError: (error) => events.push(`error:${error.message}`),
    });
    const utterance = host.spoken[0]!;
    utterance.listeners.onError({ error: "synthesis-failed" });
    utterance.listeners.onEnd();
    expect(utterance.detached).toBe(true);
    expect(events).toEqual(["error:Speech synthesis failed (synthesis-failed)."]);

    host.speakError = new Error("Audio device busy");
    adapter.speak("Sync throw", {
      onError: (error) => events.push(`sync:${error.message}`),
    });
    expect(events).toEqual([
      "error:Speech synthesis failed (synthesis-failed).",
      "sync:Audio device busy",
    ]);
  });

  it("completes empty text without hanging and cancels empty text on immediate stop", async () => {
    const { adapter } = createHarness();
    const events: Array<string> = [];

    adapter.speak("", { onDone: () => events.push("done") });
    await Promise.resolve();
    expect(events).toEqual(["done"]);

    adapter.speak("", {
      onDone: () => events.push("late-done"),
      onStopped: () => events.push("stopped"),
    });
    await adapter.stop();
    await Promise.resolve();
    expect(events).toEqual(["done", "stopped"]);
  });

  it("supports pause and resume while active", async () => {
    const { host, adapter } = createHarness();
    adapter.speak("Pauseable");
    await adapter.pause();
    await adapter.resume();
    expect(host.calls).toEqual(["speak:Pauseable", "pause", "resume"]);
  });
});

describe("speech.web module entrypoint", () => {
  it("handles missing globals, utterance constructor errors, and normal browser playback", async () => {
    const prevSynthesis = Object.getOwnPropertyDescriptor(globalThis, "speechSynthesis");
    const prevUtterance = Object.getOwnPropertyDescriptor(globalThis, "SpeechSynthesisUtterance");
    try {
      Reflect.deleteProperty(globalThis, "speechSynthesis");
      Reflect.deleteProperty(globalThis, "SpeechSynthesisUtterance");
      const missingErrors: Array<Error> = [];
      WebSpeech.speak("Unavailable", { onError: (error) => missingErrors.push(error) });
      expect(missingErrors[0]).toBeInstanceOf(NotInThisVersionError);
      await expect(WebSpeech.getAvailableVoicesAsync()).resolves.toEqual([]);
      await expect(WebSpeech.resume()).rejects.toBeInstanceOf(NotInThisVersionError);

      const fake = new FakeBrowserSpeechSynthesis();
      fake.voices = [VOICES[0]!];
      Object.defineProperty(globalThis, "speechSynthesis", { configurable: true, value: fake });

      // Throwing SpeechSynthesisUtterance constructor is caught and forwarded to onError.
      function ThrowingUtterance() {
        throw new Error("Utterance constructor blocked");
      }
      Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
        configurable: true,
        value: ThrowingUtterance,
      });
      const ctorErrors: Array<Error> = [];
      WebSpeech.speak("Boom", { onError: (error) => ctorErrors.push(error) });
      expect(ctorErrors.map((error) => error.message)).toEqual(["Utterance constructor blocked"]);

      // Normal browser global wiring: voice selection, boundary, completion, and idle stop no-op.
      Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
        configurable: true,
        value: FakeBrowserUtterance,
      });
      const voices = await WebSpeech.getAvailableVoicesAsync();
      expect(voices).toHaveLength(1);
      expect(voices[0]!.identifier).toBe("com.apple.voice.Samantha");

      const offsets: Array<number> = [];
      let finished = false;
      WebSpeech.speak("Web entrypoint", {
        voice: "com.apple.voice.Samantha",
        onBoundary: ({ charIndex }) => offsets.push(charIndex),
        onDone: () => {
          finished = true;
        },
      });
      expect(fake.spoken).toHaveLength(1);
      const utterance = fake.spoken[0]!;
      expect(utterance.voice).toBe(VOICES[0]);
      utterance.onboundary?.({ charIndex: 4, name: "word" });
      utterance.onend?.();
      expect(offsets).toEqual([4]);
      expect(finished).toBe(true);

      // Calling stop/pause/resume when idle does not touch unrelated browser speech.
      fake.calls.length = 0;
      await WebSpeech.pause();
      await WebSpeech.resume();
      await WebSpeech.stop();
      expect(fake.calls).toEqual([]);
    } finally {
      if (prevSynthesis) Object.defineProperty(globalThis, "speechSynthesis", prevSynthesis);
      else Reflect.deleteProperty(globalThis, "speechSynthesis");
      if (prevUtterance)
        Object.defineProperty(globalThis, "SpeechSynthesisUtterance", prevUtterance);
      else Reflect.deleteProperty(globalThis, "SpeechSynthesisUtterance");
    }
  });
});

it("honors a newer reading started by the previous stop callback", () => {
  const { host, adapter } = createHarness();
  const completed: string[] = [];
  adapter.speak("First", {
    onStopped: () => adapter.speak("Newest", { onDone: () => completed.push("Newest") }),
  });
  adapter.speak("Second", { onStopped: () => completed.push("Second stopped") });
  expect(host.calls).toEqual(["speak:First", "cancel", "speak:Newest"]);
  host.spoken[1]!.listeners.onEnd();
  expect(completed).toEqual(["Second stopped", "Newest"]);
});
