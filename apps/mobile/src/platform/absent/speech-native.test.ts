import { describe, expect, it } from "vite-plus/test";
import { spokenWordAt } from "@t3tools/shared/read-aloud";
import type {
  SystemSpeech,
  SystemSpeechEvent,
  SystemSpeechSpeakOptions,
  SystemSpeechVoice,
} from "../../../native/system-speech/SystemSpeech.native";
import { NotInThisVersionError } from "./errors";
import {
  clampBoundaryOffset,
  createNativeSpeechAdapter,
  normalizeNativeSpeechRate,
} from "./speech-native-adapter";
import * as AndroidSpeech from "./speech.android";

class FakeSystemSpeech implements SystemSpeech {
  voices: Array<SystemSpeechVoice> = [];
  readonly spoken: Array<{ readonly text: string; readonly options: SystemSpeechSpeakOptions }> =
    [];
  readonly calls: Array<string> = [];
  speakError: Error | null = null;
  listener: ((event: SystemSpeechEvent) => void) | null = null;
  subscribeCount = 0;
  unsubscribeCount = 0;

  speak(text: string, options: SystemSpeechSpeakOptions): void {
    this.calls.push(`speak:${options.utteranceId}:${text}`);
    if (this.speakError) throw this.speakError;
    this.spoken.push({ text, options });
  }

  pause(): void {
    this.calls.push("pause");
  }

  resume(): void {
    this.calls.push("resume");
  }

  stop(): void {
    this.calls.push("stop");
  }

  async getVoices(): Promise<SystemSpeechVoice[]> {
    return this.voices;
  }

  onEvent(listener: (event: SystemSpeechEvent) => void): () => void {
    this.subscribeCount++;
    this.listener = listener;
    return () => {
      this.unsubscribeCount++;
      if (this.listener === listener) this.listener = null;
    };
  }

  emit(event: SystemSpeechEvent): void {
    this.listener?.(event);
  }
}

describe("speech-native-adapter helpers", () => {
  it("normalizes speech rates and clamps boundary offsets", () => {
    expect(normalizeNativeSpeechRate(undefined)).toBeUndefined();
    expect(normalizeNativeSpeechRate(Number.NaN)).toBeUndefined();
    expect(normalizeNativeSpeechRate(0)).toBeUndefined();
    expect(normalizeNativeSpeechRate(0.02)).toBe(0.1);
    expect(normalizeNativeSpeechRate(1.5)).toBe(1.5);
    expect(normalizeNativeSpeechRate(25)).toBe(10);
    expect(clampBoundaryOffset(undefined, 10)).toBeNull();
    expect(clampBoundaryOffset(Number.NaN, 10)).toBeNull();
    expect(clampBoundaryOffset(-4, 10)).toBe(0);
    expect(clampBoundaryOffset(6, 10)).toBe(6);
    expect(clampBoundaryOffset(99, 10)).toBe(10);
  });
});

describe("createNativeSpeechAdapter", () => {
  it("falls back cleanly when SystemSpeech is not registered", async () => {
    const adapter = createNativeSpeechAdapter(() => null);
    const errors: Array<Error> = [];
    adapter.speak("Hello", { onError: (error) => errors.push(error) });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(NotInThisVersionError);
    await expect(adapter.getAvailableVoicesAsync()).resolves.toEqual([]);
    await expect(adapter.pause()).resolves.toBeUndefined();
    await expect(adapter.stop()).resolves.toBeUndefined();
    await expect(adapter.resume()).rejects.toBeInstanceOf(NotInThisVersionError);
  });

  it("does not invoke native stop/pause/resume while idle", async () => {
    const native = new FakeSystemSpeech();
    const adapter = createNativeSpeechAdapter(() => native);

    await adapter.stop();
    await adapter.pause();
    await adapter.resume();
    expect(native.calls).toEqual([]);
    expect(native.subscribeCount).toBe(0);
  });

  it("maps and deduplicates installed voices and forwards normalized options", async () => {
    const native = new FakeSystemSpeech();
    native.voices = [
      {
        identifier: "en-us-x-sfg-local",
        name: "en-us-x-sfg-local",
        language: "en-US",
        quality: "Enhanced",
      },
      { identifier: "en-us-x-sfg-local", name: "duplicate", language: "en-US", quality: "Default" },
      { identifier: "ko-kr-x-ism-local", name: "", language: "ko-KR", quality: "" },
    ];
    const adapter = createNativeSpeechAdapter(() => native);

    await expect(adapter.getAvailableVoicesAsync()).resolves.toEqual([
      {
        identifier: "en-us-x-sfg-local",
        name: "en-us-x-sfg-local",
        language: "en-US",
        quality: "Enhanced",
      },
      {
        identifier: "ko-kr-x-ism-local",
        name: "ko-kr-x-ism-local",
        language: "ko-KR",
        quality: "Default",
      },
    ]);

    adapter.speak("Hello world", {
      voice: "en-us-x-sfg-local",
      language: "auto",
      rate: 1.5,
      useApplicationAudioSession: true,
    });
    expect(native.spoken[0]!.options).toEqual({
      utteranceId: "speech-1",
      voice: "en-us-x-sfg-local",
      rate: 1.5,
      useApplicationAudioSession: true,
    });

    adapter.speak("Bonjour", { language: "fr-FR", rate: 25 });
    expect(native.spoken[1]!.options).toEqual({
      utteranceId: "speech-2",
      language: "fr-FR",
      rate: 10,
    });
  });

  it("tracks boundary offsets across Android stop and slice-based resume", async () => {
    const native = new FakeSystemSpeech();
    const adapter = createNativeSpeechAdapter(() => native);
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
    const firstId = native.spoken[0]!.options.utteranceId;
    native.emit({ utteranceId: firstId, kind: "boundary", charIndex: 0 });
    native.emit({ utteranceId: firstId, kind: "boundary", charIndex: 6 });
    expect(words).toEqual(["Hello", "brave"]);
    expect(offset).toBe(6);

    // Pause on Android stops active utterance and unsubscribes; resume while idle is a no-op.
    await adapter.stop();
    await adapter.resume();
    expect(native.calls).toEqual([`speak:${firstId}:${text}`, "stop"]);
    expect(native.listener).toBeNull();

    // Resume playback from saved offset by speaking the remaining slice.
    const start = offset;
    const resumedWords: Array<string> = [];
    let finished = false;
    adapter.speak(text.slice(start), {
      onBoundary: ({ charIndex }) => {
        offset = start + charIndex;
        const word = spokenWordAt(text, offset);
        if (word) resumedWords.push(text.slice(word.start, word.end));
      },
      onDone: () => {
        finished = true;
      },
    });
    const secondId = native.spoken[1]!.options.utteranceId;
    // Stale event from first utterance must be ignored.
    native.emit({ utteranceId: firstId, kind: "boundary", charIndex: 0 });
    native.emit({ utteranceId: firstId, kind: "error", error: "stale error" });

    native.emit({ utteranceId: secondId, kind: "boundary", charIndex: 0 });
    native.emit({ utteranceId: secondId, kind: "boundary", charIndex: 6 });
    native.emit({ utteranceId: secondId, kind: "done" });
    expect(resumedWords).toEqual(["brave", "world"]);
    expect(offset).toBe(12);
    expect(finished).toBe(true);
    expect(native.listener).toBeNull();
  });

  it("handles superseding speak, pause cancellation, native errors, and sync throws", async () => {
    const native = new FakeSystemSpeech();
    const adapter = createNativeSpeechAdapter(() => native);
    const events: Array<string> = [];

    adapter.speak("First", {
      onStopped: () => events.push("first:stopped"),
      onDone: () => events.push("first:done"),
      onError: (error) => events.push(`first:error:${error.message}`),
    });
    const firstId = native.spoken[0]!.options.utteranceId;

    adapter.speak("Second", {
      onStopped: () => events.push("second:stopped"),
      onError: (error) => events.push(`second:error:${error.message}`),
    });
    const secondId = native.spoken[1]!.options.utteranceId;
    expect(events).toEqual(["first:stopped"]);

    // Late events from the superseded first utterance are ignored.
    native.emit({ utteranceId: firstId, kind: "done" });
    native.emit({ utteranceId: firstId, kind: "error", error: "late" });
    expect(events).toEqual(["first:stopped"]);

    await adapter.pause();
    expect(events).toEqual(["first:stopped", "second:stopped"]);
    expect(native.calls.at(-1)).toBe("pause");
    expect(native.listener).toBeNull();

    // Native error settles and unsubscribes.
    adapter.speak("Third", {
      onDone: () => events.push("third:done"),
      onError: (error) => events.push(`third:error:${error.message}`),
    });
    const thirdId = native.spoken[2]!.options.utteranceId;
    native.emit({ utteranceId: thirdId, kind: "error", error: "Text-to-speech synthesis failed." });
    native.emit({ utteranceId: thirdId, kind: "done" });
    expect(events).toEqual([
      "first:stopped",
      "second:stopped",
      "third:error:Text-to-speech synthesis failed.",
    ]);
    expect(native.listener).toBeNull();

    // Synchronous native throw routes to onError and cleans up subscription.
    native.speakError = new Error("Native bridge error");
    adapter.speak("Fourth", {
      onError: (error) => events.push(`fourth:error:${error.message}`),
    });
    expect(events.at(-1)).toBe("fourth:error:Native bridge error");
    expect(native.listener).toBeNull();
    expect(secondId).not.toBe(firstId);
  });

  it("stops or pauses the old utterance before onStopped can reentrantly start newer speech", async () => {
    const native = new FakeSystemSpeech();
    const adapter = createNativeSpeechAdapter(() => native);
    const events: Array<string> = [];

    // Reentrant speak inside stop()'s onStopped: host.stop() must precede new speak().
    adapter.speak("Old via stop", {
      onStopped: () => {
        events.push("old:stopped");
        adapter.speak("Next after stop", {
          onDone: () => events.push("next-stop:done"),
        });
      },
    });
    await adapter.stop();
    expect(native.calls).toEqual([
      "speak:speech-1:Old via stop",
      "stop",
      "speak:speech-2:Next after stop",
    ]);
    native.emit({ utteranceId: "speech-2", kind: "done" });
    expect(events).toEqual(["old:stopped", "next-stop:done"]);

    // Reentrant speak inside pause()'s onStopped: host.pause() must precede new speak().
    native.calls.length = 0;
    events.length = 0;
    adapter.speak("Old via pause", {
      onStopped: () => {
        events.push("old-pause:stopped");
        adapter.speak("Next after pause", {
          onDone: () => events.push("next-pause:done"),
        });
      },
    });
    await adapter.pause();
    expect(native.calls).toEqual([
      "speak:speech-3:Old via pause",
      "pause",
      "speak:speech-4:Next after pause",
    ]);
    native.emit({ utteranceId: "speech-4", kind: "done" });
    expect(events).toEqual(["old-pause:stopped", "next-pause:done"]);

    // Reentrant speak inside superseding speak()'s onStopped: outer speak must not overwrite newer speech.
    native.calls.length = 0;
    events.length = 0;
    adapter.speak("First", {
      onStopped: () => {
        events.push("first:stopped");
        adapter.speak("Reentrant newer", {
          onDone: () => events.push("reentrant:done"),
        });
      },
    });
    adapter.speak("Outer superseded", {
      onStopped: () => events.push("outer:stopped"),
      onDone: () => events.push("outer:done"),
    });
    expect(native.calls).toEqual([
      "speak:speech-5:First",
      "stop",
      "speak:speech-6:Reentrant newer",
    ]);
    expect(events).toEqual(["first:stopped", "outer:stopped"]);
    native.emit({ utteranceId: "speech-6", kind: "done" });
    expect(events).toEqual(["first:stopped", "outer:stopped", "reentrant:done"]);
  });
});

describe("speech.android module entrypoint", () => {
  it("falls back gracefully when SystemSpeech is absent from NativeModuleRegistry", async () => {
    const errors: Array<Error> = [];
    AndroidSpeech.speak("Unavailable on node", { onError: (error) => errors.push(error) });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(NotInThisVersionError);
    await expect(AndroidSpeech.getAvailableVoicesAsync()).resolves.toEqual([]);
    await expect(AndroidSpeech.pause()).resolves.toBeUndefined();
    await expect(AndroidSpeech.stop()).resolves.toBeUndefined();
    await expect(AndroidSpeech.resume()).rejects.toBeInstanceOf(NotInThisVersionError);
  });
});

it("keeps the Apple subscription and utterance while paused and resumes the same voice", async () => {
  const native = new FakeSystemSpeech();
  const adapter = createNativeSpeechAdapter(() => native, "suspend");
  const events: string[] = [];
  adapter.speak("Read again", {
    onStopped: () => events.push("stopped"),
    onBoundary: ({ charIndex }) => events.push(String(charIndex)),
    onDone: () => events.push("done"),
  });
  const utteranceId = native.spoken[0]!.options.utteranceId;
  await adapter.pause();
  expect(native.unsubscribeCount).toBe(0);
  await adapter.resume();
  native.emit({ utteranceId, kind: "boundary", charIndex: 5 });
  native.emit({ utteranceId, kind: "done" });
  expect(native.calls).toEqual(["speak:speech-1:Read again", "pause", "resume"]);
  expect(events).toEqual(["5", "done"]);
  expect(native.unsubscribeCount).toBe(1);
});
