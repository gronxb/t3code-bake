import { describe, expect, it } from "vite-plus/test";
import { NativeModuleRegistry } from "@bake-native/core";
import {
  AAC_MP4_MIME_CANDIDATES,
  classifyWebInputKind,
  floatSamplesToDbfs,
  isGenuineAacMp4MimeType,
  resolveAacMp4MimeType,
  type WebMediaDeviceInfo,
  type WebMediaRecorder,
  type WebMediaRecorderCtor,
  type WebMediaStream,
  type WebMediaTrack,
  type WebPermissionState,
} from "../../native/voice-capture/browser-audio";
import { createWebVoiceCapture } from "../../native/voice-capture/VoiceCapture.web";
import type { VoiceFormat, VoiceProgress } from "../../native/voice-capture/VoiceCapture.native";

class FakeTrack implements WebMediaTrack {
  readonly kind = "audio";
  enabled = true;
  readyState = "live";
  stopped = false;
  private readonly listeners = new Map<string, Set<() => void>>();

  stop(): void {
    this.stopped = true;
    this.readyState = "ended";
  }

  addEventListener(type: "ended" | "mute", listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: "ended" | "mute", listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  trigger(type: "ended" | "mute"): void {
    if (type === "ended") this.readyState = "ended";
    for (const listener of Array.from(this.listeners.get(type) ?? [])) listener();
  }
}

class FakeStream implements WebMediaStream {
  readonly tracks: FakeTrack[];
  constructor(count = 1) {
    this.tracks = Array.from({ length: count }, () => new FakeTrack());
  }
  getAudioTracks(): ReadonlyArray<WebMediaTrack> {
    return this.tracks;
  }
  getTracks(): ReadonlyArray<WebMediaTrack> {
    return this.tracks;
  }
}

class FakeMediaRecorder implements WebMediaRecorder {
  state = "inactive";
  mimeType: string;
  ondataavailable: ((event: { readonly data: Blob }) => void) | null = null;
  onerror:
    | ((event: { readonly error?: { readonly message?: string; readonly name?: string } }) => void)
    | null = null;
  onstop: (() => void) | null = null;
  readonly stream: WebMediaStream;
  readonly options?: { readonly mimeType?: string; readonly audioBitsPerSecond?: number };
  readonly calls: string[] = [];
  autoFlushOnStop: Uint8Array<ArrayBuffer> | null = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
  ]);
  deferStop = false;

  constructor(
    stream: WebMediaStream,
    options?: { readonly mimeType?: string; readonly audioBitsPerSecond?: number },
  ) {
    this.stream = stream;
    this.options = options;
    this.mimeType = options?.mimeType ?? "";
  }

  start(timeslice?: number): void {
    this.state = "recording";
    this.calls.push(`start:${timeslice ?? ""}`);
  }

  pause(): void {
    this.state = "paused";
    this.calls.push("pause");
  }

  resume(): void {
    this.state = "recording";
    this.calls.push("resume");
  }

  stop(): void {
    this.state = "inactive";
    this.calls.push("stop");
    if (this.autoFlushOnStop) {
      this.ondataavailable?.({ data: new Blob([this.autoFlushOnStop], { type: this.mimeType }) });
    }
    if (!this.deferStop) {
      this.onstop?.();
    }
  }

  emitChunk(bytes: Uint8Array<ArrayBuffer>): void {
    this.ondataavailable?.({ data: new Blob([bytes], { type: this.mimeType }) });
  }

  emitError(message: string): void {
    this.onerror?.({ error: { message } });
  }

  completeDeferredStop(): void {
    this.onstop?.();
  }
}

function createHarness(options?: {
  readonly supportedTypes?: ReadonlySet<string>;
  readonly mimeOverride?: string;
  readonly permission?: WebPermissionState | null;
  readonly maxBufferedBytes?: number;
}) {
  const supported = options?.supportedTypes ?? new Set([AAC_MP4_MIME_CANDIDATES[0]]);
  let permState: WebPermissionState | null =
    options?.permission === undefined ? "granted" : options.permission;
  let foreground = true;
  let clockMs = 1_000;
  let meterDbfs = -18;
  let meterClosed = 0;
  const visibilityListeners = new Set<() => void>();
  const intervals = new Map<number, () => void>();
  let nextInterval = 1;

  const streams: FakeStream[] = [];
  const recorders: FakeMediaRecorder[] = [];
  const getUserMediaConstraints: MediaStreamConstraints[] = [];
  const written = new Map<string, Blob>();
  let getUserMediaImpl: ((constraints: MediaStreamConstraints) => Promise<WebMediaStream>) | null =
    null;
  let enumerateImpl: (() => Promise<ReadonlyArray<WebMediaDeviceInfo>>) | null = null;

  const devicesList: WebMediaDeviceInfo[] = [
    { deviceId: "mic-builtin", kind: "audioinput", label: "Built-in Microphone" },
    { deviceId: "mic-usb", kind: "audioinput", label: "Shure USB Mic" },
    { deviceId: "mic-bt", kind: "audioinput", label: "AirPods Hands-Free" },
    { deviceId: "spk-1", kind: "audiooutput", label: "Speaker" },
  ];

  class Ctor extends FakeMediaRecorder {
    static isTypeSupported(mimeType: string): boolean {
      return supported.has(mimeType);
    }
    constructor(
      stream: WebMediaStream,
      opts?: { readonly mimeType?: string; readonly audioBitsPerSecond?: number },
    ) {
      super(stream, opts);
      if (options?.mimeOverride !== undefined) this.mimeType = options.mimeOverride;
      recorders.push(this);
    }
  }

  const writeBlob = async (uri: string, blob: Blob) => {
    if (!uri.startsWith("file:///cache/")) {
      throw Object.assign(new Error("Expected a cache file."), { code: "E_ARGUMENT" });
    }
    if (written.has(uri)) {
      throw Object.assign(new Error("Recording already exists."), { code: "E_EXISTS" });
    }
    written.set(uri, blob);
  };

  const capture = createWebVoiceCapture({
    getMediaRecorderCtor: () => Ctor as unknown as WebMediaRecorderCtor,
    getMediaDevices: () => ({
      getUserMedia: async (constraints) => {
        getUserMediaConstraints.push(constraints);
        if (getUserMediaImpl) return getUserMediaImpl(constraints);
        const s = new FakeStream();
        streams.push(s);
        return s;
      },
      enumerateDevices: async () => (enumerateImpl ? enumerateImpl() : devicesList),
    }),
    queryPermission: async () => permState,
    createMeter: () => ({
      sampleDbfs: () => meterDbfs,
      close: () => {
        meterClosed += 1;
      },
    }),
    writeBlob,
    isForeground: () => foreground,
    subscribeVisibilityHidden: (onHidden) => {
      visibilityListeners.add(onHidden);
      return () => {
        visibilityListeners.delete(onHidden);
      };
    },
    now: () => clockMs,
    setInterval: (fn) => {
      const id = nextInterval++;
      intervals.set(id, fn);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id as number);
    },
    maxBufferedBytes: options?.maxBufferedBytes,
  });

  const format: VoiceFormat = { sampleRate: 44_100, channels: 1, bitRate: 128_000 };

  return {
    capture,
    format,
    streams,
    recorders,
    getUserMediaConstraints,
    written,
    get meterClosed() {
      return meterClosed;
    },
    get activeIntervals() {
      return intervals.size;
    },
    get visibilityListenerCount() {
      return visibilityListeners.size;
    },
    setPermission(next: WebPermissionState | null) {
      permState = next;
    },
    setForeground(next: boolean) {
      foreground = next;
    },
    advanceMs(delta: number) {
      clockMs += delta;
    },
    setMeterDbfs(next: number) {
      meterDbfs = next;
    },
    fireMeters() {
      for (const fn of Array.from(intervals.values())) fn();
    },
    hidePage() {
      foreground = false;
      for (const fn of Array.from(visibilityListeners)) fn();
    },
    setGetUserMedia(fn: ((constraints: MediaStreamConstraints) => Promise<WebMediaStream>) | null) {
      getUserMediaImpl = fn;
    },
    setEnumerate(fn: (() => Promise<ReadonlyArray<WebMediaDeviceInfo>>) | null) {
      enumerateImpl = fn;
    },
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe("VoiceCapture.web", () => {
  it("registers on import without activating a session and validates AAC mp4a.40.2 strictly", () => {
    expect(NativeModuleRegistry.get("VoiceCapture")).toBeDefined();

    expect(isGenuineAacMp4MimeType("audio/mp4;codecs=mp4a.40.2")).toBe(true);
    expect(isGenuineAacMp4MimeType("audio/mp4; codecs=mp4a.40.2")).toBe(true);
    expect(isGenuineAacMp4MimeType("audio/mp4")).toBe(true);
    expect(isGenuineAacMp4MimeType("audio/mp4;codecs=opus")).toBe(false);
    expect(isGenuineAacMp4MimeType("audio/webm;codecs=opus")).toBe(false);
    expect(isGenuineAacMp4MimeType("")).toBe(false);

    // Unsupported engine (only webm/opus or bare audio/mp4 without mp4a.40.2) must fail closed.
    const webmOnly = {
      isTypeSupported: (mime: string) => mime === "audio/webm;codecs=opus" || mime === "audio/mp4",
    } as unknown as WebMediaRecorderCtor;
    expect(resolveAacMp4MimeType(webmOnly)).toBeNull();

    expect(floatSamplesToDbfs(new Float32Array([0, 0]))).toBe(-160);
    expect(floatSamplesToDbfs(new Float32Array([1, -0.5]))).toBe(0);
    expect(floatSamplesToDbfs(new Float32Array([0.1]))).toBeCloseTo(-20, 4);

    expect(classifyWebInputKind("AirPods Hands-Free")).toBe("BluetoothSCO");
    expect(classifyWebInputKind("Shure USB Mic")).toBe("USBAudio");
    expect(classifyWebInputKind("Built-in Microphone")).toBe("MicrophoneBuiltIn");
  });

  it("fails closed when engine lacks AAC audio/mp4;codecs=mp4a.40.2 support", async () => {
    const h = createHarness({ supportedTypes: new Set(["audio/webm;codecs=opus", "audio/mp4"]) });
    expect(await h.capture.permission(false)).toEqual({ granted: false, canAskAgain: false });
    expect(await h.capture.permission(true)).toEqual({ granted: false, canAskAgain: false });
    await expect(h.capture.prepare("c1", h.format)).rejects.toMatchObject({
      code: "E_UNAVAILABLE",
    });
    expect(h.getUserMediaConstraints).toHaveLength(0);
  });

  it("never prompts on permission(false) and promptly stops tracks after explicit permission(true)", async () => {
    const h = createHarness({ permission: "prompt" });
    expect(await h.capture.permission(false)).toEqual({ granted: false, canAskAgain: true });
    expect(h.getUserMediaConstraints).toHaveLength(0);

    // Prepare fails closed with E_PERMISSION and does not prompt.
    await expect(h.capture.prepare("c1", h.format)).rejects.toMatchObject({ code: "E_PERMISSION" });
    expect(h.getUserMediaConstraints).toHaveLength(0);

    // Explicit permission(true) requests audio and stops tracks immediately.
    const granted = await h.capture.permission(true);
    expect(granted).toEqual({ granted: true, canAskAgain: true });
    expect(h.getUserMediaConstraints).toHaveLength(1);
    expect(h.streams[0]!.tracks[0]!.stopped).toBe(true);

    // Denied explicit permission maps NotAllowedError cleanly.
    const h2 = createHarness({ permission: "prompt" });
    h2.setGetUserMedia(async () => {
      h2.setPermission("denied");
      throw Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
    });
    expect(await h2.capture.permission(true)).toEqual({ granted: false, canAskAgain: false });
  });

  it("does not record during prepare, supports changing input, pauses/resumes, meters dBFS, and exports exclusively", async () => {
    const h = createHarness();
    const events: VoiceProgress[] = [];
    const unsub = h.capture.onProgress((e) => events.push(e));

    const inputs = await h.capture.prepare("rec-1", h.format);
    expect(inputs.map((i) => i.uid)).toEqual(["mic-builtin", "mic-usb", "mic-bt"]);
    expect(h.getUserMediaConstraints).toHaveLength(0);
    expect(h.recorders).toHaveLength(0);

    // Input can be changed multiple times before start().
    await h.capture.selectInput("rec-1", "mic-usb");
    await h.capture.selectInput("rec-1", "mic-bt");

    h.capture.start("rec-1");
    await flushMicrotasks();

    expect(h.getUserMediaConstraints).toHaveLength(1);
    expect(h.getUserMediaConstraints[0]!.audio).toMatchObject({
      channelCount: 1,
      sampleRate: 44_100,
      deviceId: { exact: "mic-bt" },
    });
    expect(h.recorders).toHaveLength(1);
    expect(h.recorders[0]!.options).toEqual({
      mimeType: "audio/mp4;codecs=mp4a.40.2",
      audioBitsPerSecond: 128_000,
    });
    expect(h.recorders[0]!.calls).toEqual(["start:1000"]);

    // Changing input after start fails closed.
    await expect(h.capture.selectInput("rec-1", "mic-builtin")).rejects.toMatchObject({
      code: "E_ARGUMENT",
    });

    // Metering emits duration + dBFS while recording, mutes track + pauses during pause, resumes cleanly.
    h.advanceMs(300);
    h.setMeterDbfs(-14);
    h.fireMeters();
    expect(events[0]).toEqual({ id: "rec-1", durationMillis: 300, metering: -14 });

    h.advanceMs(200);
    h.capture.pause("rec-1");
    expect(h.recorders[0]!.calls).toContain("pause");
    expect(h.streams[0]!.tracks[0]!.enabled).toBe(false);
    expect(h.activeIntervals).toBe(0);
    expect(events.at(-1)).toEqual({ id: "rec-1", durationMillis: 500, metering: -160 });

    // Time while paused does not count toward duration.
    h.advanceMs(2_000);
    h.capture.start("rec-1");
    expect(h.recorders[0]!.calls).toContain("resume");
    expect(h.streams[0]!.tracks[0]!.enabled).toBe(true);
    h.advanceMs(400);
    h.setMeterDbfs(-6);
    h.fireMeters();
    expect(events.at(-1)).toEqual({ id: "rec-1", durationMillis: 900, metering: -6 });

    // Finish stops tracks, closes meter, detaches listeners, and writes exclusive M4A blob.
    const dest = "file:///cache/clip-1.m4a";
    await h.capture.finish("rec-1", dest);
    expect(h.streams[0]!.tracks[0]!.stopped).toBe(true);
    expect(h.meterClosed).toBe(1);
    expect(h.activeIntervals).toBe(0);
    expect(h.visibilityListenerCount).toBe(0);
    const saved = h.written.get(dest);
    expect(saved).toBeDefined();
    expect(saved!.size).toBe(8);
    expect(saved!.type).toBe("audio/mp4;codecs=mp4a.40.2");

    unsub();
  });

  it("stops tracks promptly on discard during pending getUserMedia, track end, backgrounding, and buffer cap", async () => {
    // 1) discard(id) while getUserMedia is pending stops the stream as soon as it resolves.
    const h1 = createHarness();
    const pending = Promise.withResolvers<WebMediaStream>();
    h1.setGetUserMedia(() => pending.promise);
    await h1.capture.prepare("p1", h1.format);
    h1.capture.start("p1");
    h1.capture.discard("p1");
    const lateStream = new FakeStream();
    pending.resolve(lateStream);
    await flushMicrotasks();
    expect(lateStream.tracks[0]!.stopped).toBe(true);
    expect(h1.recorders).toHaveLength(0);

    // 2) pause(id) while getUserMedia is pending stops resolved tracks and allows resuming later.
    const h2 = createHarness();
    const pending2 = Promise.withResolvers<WebMediaStream>();
    h2.setGetUserMedia(() => pending2.promise);
    await h2.capture.prepare("p2", h2.format);
    h2.capture.start("p2");
    h2.capture.pause("p2");
    const lateStream2 = new FakeStream();
    pending2.resolve(lateStream2);
    await flushMicrotasks();
    expect(lateStream2.tracks[0]!.stopped).toBe(true);
    expect(h2.recorders).toHaveLength(0);
    h2.setGetUserMedia(null);
    h2.capture.start("p2");
    await flushMicrotasks();
    expect(h2.recorders).toHaveLength(1);
    h2.capture.discard("p2");
    expect(h2.streams[0]!.tracks[0]!.stopped).toBe(true);

    // 3) Track ended interrupts, stops tracks, cleans listeners, and emits terminal error.
    const h3 = createHarness();
    const ev3: VoiceProgress[] = [];
    h3.capture.onProgress((e) => ev3.push(e));
    await h3.capture.prepare("int-track", h3.format);
    h3.capture.start("int-track");
    await flushMicrotasks();
    h3.advanceMs(350);
    h3.streams[0]!.tracks[0]!.trigger("ended");
    expect(h3.streams[0]!.tracks[0]!.stopped).toBe(true);
    expect(h3.visibilityListenerCount).toBe(0);
    expect(ev3).toEqual([
      { id: "int-track", durationMillis: 350, error: "Microphone input ended." },
    ]);

    // 4) Page moving to background interrupts foreground capture cleanly.
    const h4 = createHarness();
    const ev4: VoiceProgress[] = [];
    h4.capture.onProgress((e) => ev4.push(e));
    await h4.capture.prepare("int-bg", h4.format);
    h4.capture.start("int-bg");
    await flushMicrotasks();
    h4.hidePage();
    expect(h4.streams[0]!.tracks[0]!.stopped).toBe(true);
    expect(ev4.at(-1)?.error).toContain("background");

    // 5) Exceeding maxBufferedBytes interrupts instead of buffering indefinitely.
    const h5 = createHarness({ maxBufferedBytes: 100 });
    const ev5: VoiceProgress[] = [];
    h5.capture.onProgress((e) => ev5.push(e));
    await h5.capture.prepare("cap-1", h5.format);
    h5.capture.start("cap-1");
    await flushMicrotasks();
    h5.recorders[0]!.emitChunk(new Uint8Array(60));
    expect(ev5).toHaveLength(0);
    h5.recorders[0]!.emitChunk(new Uint8Array(60));
    expect(h5.streams[0]!.tracks[0]!.stopped).toBe(true);
    expect(ev5.at(-1)?.error).toContain("maximum web buffer size");
  });

  it("rejects non-AAC runtime fallback, enforces id-scoped discard, and cancels pending prepare/finish races", async () => {
    // 1) Engine silently falling back to audio/webm;codecs=opus fails closed.
    const hWebm = createHarness({ mimeOverride: "audio/webm;codecs=opus" });
    const webmEvents: VoiceProgress[] = [];
    hWebm.capture.onProgress((e) => webmEvents.push(e));
    await hWebm.capture.prepare("bad-mime", hWebm.format);
    hWebm.capture.start("bad-mime");
    await flushMicrotasks();
    expect(hWebm.streams[0]!.tracks[0]!.stopped).toBe(true);
    expect(webmEvents.at(-1)?.error).toContain("audio/webm;codecs=opus");

    // 2) discard(other) does not disturb active session; discard during pending prepare cancels prepare.
    const h = createHarness();
    const enumGate = Promise.withResolvers<ReadonlyArray<WebMediaDeviceInfo>>();
    h.setEnumerate(() => enumGate.promise);
    const prepPromise = h.capture.prepare("race-prep", h.format);
    h.capture.discard("race-prep");
    enumGate.resolve([]);
    await expect(prepPromise).rejects.toMatchObject({ code: "E_FAILED" });

    h.setEnumerate(null);
    await h.capture.prepare("owner-a", h.format);
    h.capture.start("owner-a");
    await flushMicrotasks();
    h.capture.discard("owner-b");
    expect(h.streams[0]!.tracks[0]!.stopped).toBe(false);

    // 3) discard(id) during deferred finish() aborts export and leaves no file written.
    h.recorders[0]!.deferStop = true;
    const finishPromise = h.capture.finish("owner-a", "file:///cache/canceled.m4a");
    h.capture.discard("owner-a");
    await expect(finishPromise).rejects.toMatchObject({ code: "E_FAILED" });
    expect(h.written.has("file:///cache/canceled.m4a")).toBe(false);
    expect(h.streams[0]!.tracks[0]!.stopped).toBe(true);

    // 4) Replacing a session stops previous tracks; exclusive destination clash tears down cleanly.
    const hRep = createHarness();
    const firstEv: VoiceProgress[] = [];
    const secondEv: VoiceProgress[] = [];
    const unsubFirst = hRep.capture.onProgress((e) => firstEv.push(e));
    const unsubSecond = hRep.capture.onProgress((e) => secondEv.push(e));
    unsubFirst(); // Older unsubscribe must not drop the newer listener.
    await hRep.capture.prepare("first", hRep.format);
    hRep.capture.start("first");
    await flushMicrotasks();
    await hRep.capture.prepare("second", hRep.format);
    expect(hRep.streams[0]!.tracks[0]!.stopped).toBe(true);

    hRep.capture.start("second");
    await flushMicrotasks();
    hRep.advanceMs(120);
    hRep.fireMeters();
    expect(firstEv).toHaveLength(0);
    expect(secondEv.at(-1)?.id).toBe("second");

    const sameDest = "file:///cache/existing.m4a";
    hRep.written.set(sameDest, new Blob([new Uint8Array([1])], { type: "audio/mp4" }));
    await expect(hRep.capture.finish("second", sameDest)).rejects.toMatchObject({
      code: "E_EXISTS",
    });
    expect(hRep.streams[1]!.tracks[0]!.stopped).toBe(true);
    unsubSecond();
  });
});
