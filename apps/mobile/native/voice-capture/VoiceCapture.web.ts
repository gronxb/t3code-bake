import { registerWebModule } from "@bake-native/core";
import { writeRecordingBlob } from "../file-system/FileSystem.web";
import {
  defaultMediaRecorderCtor,
  defaultMediaDevices,
  defaultQueryPermission,
  defaultCreateMeter,
  defaultIsForeground,
  defaultSubscribeVisibilityHidden,
  MIN_METERING_DBFS,
  resolveAacMp4MimeType,
  isGenuineAacMp4MimeType,
  classifyWebInputKind,
  type WebAudioMeter,
  type WebMediaDevices,
  type WebMediaRecorder,
  type WebMediaRecorderCtor,
  type WebMediaStream,
  type WebPermissionState,
  type WebVoiceCaptureEnv,
} from "./browser-audio";
import type {
  VoiceCapture,
  VoiceFormat,
  VoiceInputDevice,
  VoicePermission,
  VoiceProgress,
} from "./VoiceCapture.native";

export const DEFAULT_MAX_BUFFERED_BYTES = 25 * 1024 * 1024; // 25 MiB cap prevents indefinite RAM growth.
const METERING_INTERVAL_MS = 60;
const RECORDER_TIMESLICE_MS = 1000;
const STOP_TIMEOUT_MS = 5000;

function failure(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

function validateFormat(format: VoiceFormat) {
  if (
    !Number.isSafeInteger(format.sampleRate) ||
    format.sampleRate < 8_000 ||
    format.sampleRate > 192_000
  ) {
    throw failure(
      "E_ARGUMENT",
      `VoiceCapture.prepare: sampleRate out of range (${format.sampleRate}).`,
    );
  }
  if (!Number.isSafeInteger(format.channels) || format.channels < 1 || format.channels > 2) {
    throw failure("E_ARGUMENT", "VoiceCapture.prepare: channels must be 1 or 2.");
  }
  if (!Number.isSafeInteger(format.bitRate) || format.bitRate < 8_000 || format.bitRate > 512_000) {
    throw failure("E_ARGUMENT", `VoiceCapture.prepare: bitRate out of range (${format.bitRate}).`);
  }
}

function stopAllTracks(stream: WebMediaStream | null | undefined) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Best-effort track teardown.
    }
  }
}

function setTracksEnabled(stream: WebMediaStream | null | undefined, enabled: boolean) {
  if (!stream) return;
  for (const track of stream.getAudioTracks()) {
    try {
      track.enabled = enabled;
    } catch {
      // Ignore read-only track wrappers.
    }
  }
}

interface ActiveSession {
  readonly token: number;
  readonly id: string;
  readonly format: VoiceFormat;
  readonly mimeType: string;
  readonly availableInputs: ReadonlyArray<VoiceInputDevice>;
  selectedInputUid: string | null;
  phase: "prepared" | "starting" | "recording" | "paused" | "finishing" | "closed";
  startSeq: number;
  accumulatedMs: number;
  segmentStartMs: number;
  stream: WebMediaStream | null;
  recorder: WebMediaRecorder | null;
  meter: WebAudioMeter | null;
  meterTimer: unknown;
  detachTrackListeners: (() => void) | null;
  detachVisibility: (() => void) | null;
  chunks: Blob[];
  bufferedBytes: number;
  cancelFinish: (() => void) | null;
}

export function createWebVoiceCapture(env: WebVoiceCaptureEnv = {}): VoiceCapture {
  const getRecorderCtor = env.getMediaRecorderCtor ?? defaultMediaRecorderCtor;
  const getDevices = env.getMediaDevices ?? defaultMediaDevices;
  const queryPermission = env.queryPermission ?? defaultQueryPermission;
  const createMeter = env.createMeter ?? defaultCreateMeter;
  const writeBlob = env.writeBlob ?? writeRecordingBlob;
  const isForeground = env.isForeground ?? defaultIsForeground;
  const subscribeVisibilityHidden =
    env.subscribeVisibilityHidden ?? defaultSubscribeVisibilityHidden;
  const now = env.now ?? (() => Date.now());
  const scheduleInterval = env.setInterval ?? ((fn, ms) => globalThis.setInterval(fn, ms));
  const cancelInterval =
    env.clearInterval ??
    ((handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>));
  const scheduleTimeout = env.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const cancelTimeout =
    env.clearTimeout ??
    ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  const maxBufferedBytes = env.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;

  let nextToken = 1;
  let prepareSeq = 0;
  let pendingPrepare: { readonly seq: number; readonly id: string; canceled: boolean } | null =
    null;
  let active: ActiveSession | null = null;
  let progressListener: { readonly emit: (progress: VoiceProgress) => void } | null = null;
  let rememberedPermission: WebPermissionState | null = null;

  function emitProgress(progress: VoiceProgress) {
    progressListener?.emit(progress);
  }

  function currentDurationMs(session: ActiveSession): number {
    if (session.phase === "recording") {
      return Math.max(
        0,
        Math.round(session.accumulatedMs + Math.max(0, now() - session.segmentStartMs)),
      );
    }
    return Math.max(0, Math.round(session.accumulatedMs));
  }

  function stopMetering(session: ActiveSession) {
    if (session.meterTimer != null) {
      cancelInterval(session.meterTimer);
      session.meterTimer = null;
    }
  }

  function teardownSession(session: ActiveSession) {
    if (session.phase === "closed") return;
    session.phase = "closed";
    session.startSeq += 1;
    stopMetering(session);
    session.cancelFinish?.();
    session.cancelFinish = null;
    session.detachVisibility?.();
    session.detachVisibility = null;
    session.detachTrackListeners?.();
    session.detachTrackListeners = null;

    const recorder = session.recorder;
    session.recorder = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Best-effort stop during teardown.
        }
      }
    }

    const meter = session.meter;
    session.meter = null;
    try {
      meter?.close();
    } catch {}

    const stream = session.stream;
    session.stream = null;
    stopAllTracks(stream);

    session.chunks.length = 0;
    session.bufferedBytes = 0;
  }

  function interruptSession(session: ActiveSession, reason: string) {
    if (active !== session || session.phase === "closed") return;
    const durationMillis = currentDurationMs(session);
    active = null;
    teardownSession(session);
    emitProgress({ id: session.id, durationMillis, error: reason });
  }

  function startMeteringTimer(session: ActiveSession) {
    stopMetering(session);
    const token = session.token;
    session.meterTimer = scheduleInterval(() => {
      if (active?.token !== token || session.phase !== "recording") return;
      const metering = session.meter ? session.meter.sampleDbfs() : MIN_METERING_DBFS;
      emitProgress({
        id: session.id,
        durationMillis: currentDurationMs(session),
        metering,
      });
    }, METERING_INTERVAL_MS);
  }

  async function enumerateAudioInputs(devicesApi: WebMediaDevices): Promise<VoiceInputDevice[]> {
    if (typeof devicesApi.enumerateDevices !== "function") return [];
    const raw = await devicesApi.enumerateDevices();
    const seen = new Set<string>();
    const out: VoiceInputDevice[] = [];
    for (const dev of raw) {
      if (dev.kind !== "audioinput" || !dev.deviceId || seen.has(dev.deviceId)) continue;
      seen.add(dev.deviceId);
      const label = dev.label.trim();
      const kind = classifyWebInputKind(label);
      out.push({ uid: dev.deviceId, name: label || "Microphone", kind });
    }
    return out;
  }

  function requireAacSupport(): {
    ctor: WebMediaRecorderCtor;
    devices: WebMediaDevices;
    mimeType: string;
  } {
    const ctor = getRecorderCtor();
    const devices = getDevices();
    const mimeType = resolveAacMp4MimeType(ctor);
    if (!ctor || !devices || !mimeType) {
      throw failure(
        "E_UNAVAILABLE",
        "AAC audio/mp4 (mp4a.40.2) voice capture is not supported in this browser.",
      );
    }
    return { ctor, devices, mimeType };
  }

  async function checkPassivePermission(): Promise<VoicePermission> {
    const ctor = getRecorderCtor();
    const devices = getDevices();
    if (!ctor || !devices || !resolveAacMp4MimeType(ctor)) {
      return { granted: false, canAskAgain: false };
    }
    const queried = await queryPermission();
    if (queried === "granted") {
      rememberedPermission = "granted";
      return { granted: true, canAskAgain: true };
    }
    if (queried === "denied") {
      rememberedPermission = "denied";
      return { granted: false, canAskAgain: false };
    }
    if (queried === "prompt") {
      return { granted: false, canAskAgain: true };
    }
    if (rememberedPermission === "granted") {
      return { granted: true, canAskAgain: true };
    }
    if (rememberedPermission === "denied") {
      return { granted: false, canAskAgain: false };
    }
    // Fallback for browsers without Permissions.query("microphone") (e.g. Safari): labeled audioinput implies grant.
    try {
      const inputs = await enumerateAudioInputs(devices);
      if (inputs.some((d) => d.name && d.name !== "Microphone")) {
        rememberedPermission = "granted";
        return { granted: true, canAskAgain: true };
      }
    } catch {
      // Ignore enumeration errors on passive probe.
    }
    return { granted: false, canAskAgain: true };
  }

  async function acquireAndStartRecorder(session: ActiveSession, myStartSeq: number) {
    let stream: WebMediaStream | null = null;
    try {
      const { ctor, devices } = requireAacSupport();
      if (!isForeground()) {
        interruptSession(session, "Voice recording requires the app to be in the foreground.");
        return;
      }
      const audioConstraints: MediaTrackConstraints = {
        channelCount: session.format.channels,
        sampleRate: session.format.sampleRate,
        ...(session.selectedInputUid ? { deviceId: { exact: session.selectedInputUid } } : {}),
      };
      stream = await devices.getUserMedia({ audio: audioConstraints });

      // If canceled, replaced, interrupted, or paused before getUserMedia resolved, stop tracks immediately.
      if (active !== session || session.phase !== "starting" || session.startSeq !== myStartSeq) {
        stopAllTracks(stream);
        return;
      }

      const recorder = new ctor(stream, {
        mimeType: session.mimeType,
        audioBitsPerSecond: session.format.bitRate,
      });
      if (recorder.mimeType && !isGenuineAacMp4MimeType(recorder.mimeType)) {
        stopAllTracks(stream);
        interruptSession(
          session,
          `Browser fell back to unsupported recording MIME type "${recorder.mimeType}".`,
        );
        return;
      }

      session.stream = stream;
      session.recorder = recorder;
      session.meter = createMeter(stream);

      const onTrackEnded = () => {
        interruptSession(session, "Microphone input ended.");
      };
      const tracks = stream.getAudioTracks();
      for (const track of tracks) {
        track.addEventListener?.("ended", onTrackEnded);
      }
      session.detachTrackListeners = () => {
        for (const track of tracks) {
          track.removeEventListener?.("ended", onTrackEnded);
        }
      };

      session.detachVisibility = subscribeVisibilityHidden(() => {
        interruptSession(
          session,
          "Recording was interrupted because the page moved to the background.",
        );
      });

      recorder.ondataavailable = (event) => {
        if (session.phase === "closed" || !event.data || event.data.size <= 0) return;
        if (event.data.type && !isGenuineAacMp4MimeType(event.data.type)) {
          interruptSession(
            session,
            `Browser emitted unsupported recording MIME type "${event.data.type}".`,
          );
          return;
        }
        if (session.bufferedBytes + event.data.size > maxBufferedBytes) {
          interruptSession(session, "Recording exceeded the maximum web buffer size.");
          return;
        }
        session.chunks.push(event.data);
        session.bufferedBytes += event.data.size;
      };

      recorder.onerror = (event) => {
        const msg = event.error?.message || event.error?.name || "MediaRecorder error.";
        interruptSession(session, msg);
      };

      recorder.start(RECORDER_TIMESLICE_MS);
      session.segmentStartMs = now();
      session.phase = "recording";
      startMeteringTimer(session);
    } catch (error) {
      stopAllTracks(stream);
      const errObj = error as { name?: string; message?: string };
      if (errObj?.name === "NotAllowedError" || errObj?.name === "PermissionDeniedError") {
        rememberedPermission = "denied";
      }
      interruptSession(
        session,
        errObj?.message || errObj?.name || "Failed to start microphone recording.",
      );
    }
  }

  return {
    async permission(request: boolean): Promise<VoicePermission> {
      const passive = await checkPassivePermission();
      if (!request || passive.granted) return passive;
      const ctor = getRecorderCtor();
      const devices = getDevices();
      if (!ctor || !devices || !resolveAacMp4MimeType(ctor)) {
        return { granted: false, canAskAgain: false };
      }
      if (!isForeground()) {
        return { granted: false, canAskAgain: passive.canAskAgain };
      }
      let stream: WebMediaStream | null = null;
      try {
        stream = await devices.getUserMedia({ audio: true });
        rememberedPermission = "granted";
        return { granted: true, canAskAgain: true };
      } catch (error) {
        const name = (error as { name?: string } | null)?.name ?? "";
        if (
          name === "NotAllowedError" ||
          name === "PermissionDeniedError" ||
          name === "SecurityError"
        ) {
          rememberedPermission = "denied";
          const recheck = await queryPermission();
          return { granted: false, canAskAgain: recheck === "prompt" };
        }
        return { granted: false, canAskAgain: true };
      } finally {
        stopAllTracks(stream);
      }
    },

    async prepare(id: string, format: VoiceFormat): Promise<VoiceInputDevice[]> {
      if (!id || !id.trim()) {
        throw failure("E_ARGUMENT", "VoiceCapture.prepare: id must not be blank.");
      }
      validateFormat(format);
      const { devices, mimeType } = requireAacSupport();
      if (!isForeground()) {
        throw failure("E_FAILED", "VoiceCapture.prepare: voice recording requires the foreground.");
      }

      const seq = ++prepareSeq;
      if (pendingPrepare) pendingPrepare.canceled = true;
      const myPrepare = { seq, id, canceled: false };
      pendingPrepare = myPrepare;

      let perm: VoicePermission;
      try {
        perm = await checkPassivePermission();
      } catch (error) {
        if (pendingPrepare === myPrepare) pendingPrepare = null;
        throw error;
      }
      if (prepareSeq !== seq || myPrepare.canceled) {
        if (pendingPrepare === myPrepare) pendingPrepare = null;
        throw failure("E_FAILED", "VoiceCapture.prepare: recording was canceled.");
      }
      if (!perm.granted) {
        if (pendingPrepare === myPrepare) pendingPrepare = null;
        throw failure(
          "E_PERMISSION",
          "VoiceCapture.prepare: microphone permission is not granted.",
        );
      }

      let inputs: VoiceInputDevice[];
      try {
        inputs = await enumerateAudioInputs(devices);
      } catch (error) {
        if (pendingPrepare === myPrepare) pendingPrepare = null;
        throw failure(
          "E_FAILED",
          `VoiceCapture.prepare: could not list microphones (${error instanceof Error ? error.message : String(error)}).`,
        );
      }

      if (pendingPrepare === myPrepare) pendingPrepare = null;
      if (prepareSeq !== seq || myPrepare.canceled) {
        throw failure("E_FAILED", "VoiceCapture.prepare: recording was canceled.");
      }

      const previous = active;
      active = {
        token: nextToken++,
        id,
        format: { ...format },
        mimeType,
        availableInputs: inputs,
        selectedInputUid: null,
        phase: "prepared",
        startSeq: 0,
        accumulatedMs: 0,
        segmentStartMs: 0,
        stream: null,
        recorder: null,
        meter: null,
        meterTimer: null,
        detachTrackListeners: null,
        detachVisibility: null,
        chunks: [],
        bufferedBytes: 0,
        cancelFinish: null,
      };
      if (previous) teardownSession(previous);
      return inputs.slice();
    },

    async selectInput(id: string, uid: string): Promise<void> {
      if (!uid || !uid.trim()) {
        throw failure("E_ARGUMENT", "VoiceCapture.selectInput: uid must not be blank.");
      }
      const session = active;
      if (!session || session.id !== id) {
        throw failure("E_NOT_FOUND", `VoiceCapture.selectInput: unknown capture session "${id}".`);
      }
      if (session.phase !== "prepared") {
        throw failure(
          "E_ARGUMENT",
          "VoiceCapture.selectInput: input can only be changed before recording starts.",
        );
      }
      const devices = getDevices();
      const liveInputs = devices ? await enumerateAudioInputs(devices) : session.availableInputs;
      const list = liveInputs.length > 0 ? liveInputs : session.availableInputs;
      if (!list.some((d) => d.uid === uid)) {
        throw failure(
          "E_NOT_FOUND",
          `VoiceCapture.selectInput: microphone "${uid}" is not available.`,
        );
      }
      if (active !== session || session.phase !== "prepared") {
        throw failure(
          "E_NOT_FOUND",
          `VoiceCapture.selectInput: capture session "${id}" is no longer ready.`,
        );
      }
      session.selectedInputUid = uid;
    },

    start(id: string): void {
      const session = active;
      if (!session || session.id !== id) {
        throw failure("E_NOT_FOUND", `VoiceCapture.start: unknown capture session "${id}".`);
      }
      if (session.phase === "recording" || session.phase === "starting") return;
      if (session.phase === "finishing" || session.phase === "closed") {
        throw failure(
          "E_FAILED",
          `VoiceCapture.start: capture session "${id}" is already finishing.`,
        );
      }
      if (!isForeground()) {
        active = null;
        teardownSession(session);
        throw failure("E_FAILED", "VoiceCapture.start: voice recording requires the foreground.");
      }
      if (session.phase === "paused" && session.recorder) {
        setTracksEnabled(session.stream, true);
        try {
          session.recorder.resume();
        } catch (error) {
          active = null;
          teardownSession(session);
          throw failure(
            "E_FAILED",
            `VoiceCapture.start: failed to resume (${error instanceof Error ? error.message : String(error)}).`,
          );
        }
        session.segmentStartMs = now();
        session.phase = "recording";
        startMeteringTimer(session);
        return;
      }

      session.phase = "starting";
      const myStartSeq = ++session.startSeq;
      void acquireAndStartRecorder(session, myStartSeq);
    },

    pause(id: string): void {
      const session = active;
      if (!session || session.id !== id) return;
      if (session.phase === "starting") {
        // Cancel pending getUserMedia so resolved tracks are stopped immediately; next start() re-acquires.
        session.startSeq += 1;
        session.phase = "paused";
        return;
      }
      if (session.phase !== "recording" || !session.recorder) return;
      stopMetering(session);
      session.accumulatedMs = currentDurationMs(session);
      try {
        session.recorder.pause();
      } catch (error) {
        active = null;
        teardownSession(session);
        throw failure(
          "E_FAILED",
          `VoiceCapture.pause: failed to pause (${error instanceof Error ? error.message : String(error)}).`,
        );
      }
      setTracksEnabled(session.stream, false);
      session.phase = "paused";
      emitProgress({
        id: session.id,
        durationMillis: Math.round(session.accumulatedMs),
        metering: MIN_METERING_DBFS,
      });
    },

    async finish(id: string, uri: string): Promise<void> {
      if (!uri || !/^[\0-\x20]*file:/i.test(uri)) {
        throw failure("E_ARGUMENT", "VoiceCapture.finish: expected a local cache file URI.");
      }
      const session = active;
      if (!session || session.id !== id) {
        throw failure("E_NOT_FOUND", `VoiceCapture.finish: unknown capture session "${id}".`);
      }
      if (session.phase === "prepared" || session.phase === "starting" || !session.recorder) {
        active = null;
        teardownSession(session);
        throw failure("E_FAILED", "VoiceCapture.finish: recording was never started.");
      }
      if (session.phase === "finishing" || session.phase === "closed") {
        throw failure("E_FAILED", "VoiceCapture.finish: recording is already finishing.");
      }

      session.accumulatedMs = currentDurationMs(session);
      session.phase = "finishing";
      stopMetering(session);
      session.detachVisibility?.();
      session.detachVisibility = null;
      session.detachTrackListeners?.();
      session.detachTrackListeners = null;

      const recorder = session.recorder;
      const requestedMime = session.mimeType;
      let canceled = false;

      try {
        await new Promise<void>((resolve, reject) => {
          if (recorder.state === "inactive") {
            resolve();
            return;
          }
          let settled = false;
          const timer = scheduleTimeout(() => {
            if (settled) return;
            settled = true;
            reject(
              failure("E_FAILED", "VoiceCapture.finish: timed out waiting for MediaRecorder stop."),
            );
          }, STOP_TIMEOUT_MS);
          const done = (err?: Error) => {
            if (settled) return;
            settled = true;
            cancelTimeout(timer);
            session.cancelFinish = null;
            if (err) reject(err);
            else resolve();
          };
          session.cancelFinish = () => {
            canceled = true;
            done(failure("E_FAILED", "VoiceCapture.finish: recording was canceled."));
          };
          recorder.onstop = () => done();
          recorder.onerror = (event) => {
            done(
              failure(
                "E_FAILED",
                event.error?.message || event.error?.name || "MediaRecorder stop error.",
              ),
            );
          };
          try {
            recorder.stop();
          } catch (error) {
            done(
              failure(
                "E_FAILED",
                error instanceof Error ? error.message : "Failed to stop MediaRecorder.",
              ),
            );
          }
        });

        // Stop tracks and audio meter as soon as MediaRecorder finishes flushing final chunks.
        stopAllTracks(session.stream);
        session.stream = null;
        session.meter?.close();
        session.meter = null;

        if (canceled || active !== session) {
          throw failure("E_FAILED", "VoiceCapture.finish: recording was canceled.");
        }

        const actualMime = (recorder.mimeType || requestedMime).trim();
        if (!isGenuineAacMp4MimeType(actualMime)) {
          throw failure(
            "E_UNAVAILABLE",
            `VoiceCapture.finish: unsupported non-AAC output type "${actualMime}".`,
          );
        }

        const blob = new Blob(session.chunks, { type: actualMime });
        session.chunks.length = 0;
        session.bufferedBytes = 0;

        if (blob.size <= 0) {
          throw failure("E_FAILED", "VoiceCapture.finish: recording produced no audio data.");
        }

        await writeBlob(uri, blob);
      } finally {
        if (active === session) active = null;
        teardownSession(session);
      }
    },

    discard(id: string): void {
      if (pendingPrepare && pendingPrepare.id === id) {
        pendingPrepare.canceled = true;
        pendingPrepare = null;
      }
      if (active && active.id === id) {
        const dropped = active;
        active = null;
        teardownSession(dropped);
      }
    },

    onProgress(listener: (progress: VoiceProgress) => void) {
      const slot = { emit: listener };
      progressListener = slot;
      return () => {
        if (progressListener === slot) progressListener = null;
      };
    },
  };
}

registerWebModule("VoiceCapture", createWebVoiceCapture());
