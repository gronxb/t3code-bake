/**
 * RFC 6381 / MDN AAC-LC in ISO BMFF MP4 container MIME candidates.
 * Bare "audio/mp4" is intentionally excluded because browsers (e.g. Chromium) may negotiate Opus-in-MP4.
 */
export const AAC_MP4_MIME_CANDIDATES = [
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4; codecs=mp4a.40.2",
] as const;

export const MIN_METERING_DBFS = -160;
export interface WebMediaTrack {
  readonly kind?: string;
  enabled?: boolean;
  readonly readyState?: string;
  stop(): void;
  addEventListener?(type: "ended" | "mute", listener: () => void): void;
  removeEventListener?(type: "ended" | "mute", listener: () => void): void;
}

export interface WebMediaStream {
  getAudioTracks(): ReadonlyArray<WebMediaTrack>;
  getTracks(): ReadonlyArray<WebMediaTrack>;
}

export interface WebMediaRecorder {
  readonly state: string;
  readonly mimeType: string;
  ondataavailable: ((event: { readonly data: Blob }) => void) | null;
  onerror:
    | ((event: { readonly error?: { readonly message?: string; readonly name?: string } }) => void)
    | null;
  onstop: (() => void) | null;
  start(timeslice?: number): void;
  pause(): void;
  resume(): void;
  stop(): void;
}

export interface WebMediaRecorderCtor {
  new (
    stream: WebMediaStream,
    options?: { readonly mimeType?: string; readonly audioBitsPerSecond?: number },
  ): WebMediaRecorder;
  isTypeSupported(mimeType: string): boolean;
}

export interface WebMediaDeviceInfo {
  readonly deviceId: string;
  readonly kind: string;
  readonly label: string;
}

export interface WebMediaDevices {
  getUserMedia(constraints: MediaStreamConstraints): Promise<WebMediaStream>;
  enumerateDevices?: () => Promise<ReadonlyArray<WebMediaDeviceInfo>>;
}

export interface WebAudioMeter {
  sampleDbfs(): number;
  close(): void;
}

export type WebPermissionState = "granted" | "denied" | "prompt";

export interface WebVoiceCaptureEnv {
  readonly getMediaRecorderCtor?: () => WebMediaRecorderCtor | null;
  readonly getMediaDevices?: () => WebMediaDevices | null;
  readonly queryPermission?: () => Promise<WebPermissionState | null>;
  readonly createMeter?: (stream: WebMediaStream) => WebAudioMeter | null;
  readonly writeBlob?: (uri: string, blob: Blob) => Promise<void>;
  readonly isForeground?: () => boolean;
  readonly subscribeVisibilityHidden?: (onHidden: () => void) => () => void;
  readonly now?: () => number;
  readonly setInterval?: (fn: () => void, ms: number) => unknown;
  readonly clearInterval?: (handle: unknown) => void;
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
  readonly maxBufferedBytes?: number;
}

export function resolveAacMp4MimeType(ctor: WebMediaRecorderCtor | null): string | null {
  if (!ctor || typeof ctor.isTypeSupported !== "function") return null;
  for (const candidate of AAC_MP4_MIME_CANDIDATES) {
    try {
      if (ctor.isTypeSupported(candidate)) return candidate;
    } catch {
      // Ignore engine-specific validation errors and try the next candidate.
    }
  }
  return null;
}

/** Verifies an actual recorder/blob MIME type is audio/mp4 and, when codecs are named, AAC (mp4a.40.*). */
export function isGenuineAacMp4MimeType(mimeType: string): boolean {
  const normalized = mimeType.trim().toLowerCase();
  if (!normalized) return false;
  const parts = normalized.split(";").map((part) => part.trim());
  if (parts[0] !== "audio/mp4") return false;
  const codecsParam = parts.find((part) => part.startsWith("codecs="));
  if (!codecsParam) return true;
  const codecs = codecsParam
    .slice("codecs=".length)
    .replace(/^["']|["']$/g, "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  return codecs.length === 1 && /^mp4a\.40(?:\.\d+)?$/.test(codecs[0]!);
}

export function floatSamplesToDbfs(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]!);
    if (abs > peak) peak = abs;
  }
  if (!Number.isFinite(peak) || peak <= 0) return MIN_METERING_DBFS;
  const clamped = Math.min(peak, 1);
  return Math.max(MIN_METERING_DBFS, Math.min(0, 20 * Math.log10(clamped)));
}

export function classifyWebInputKind(label: string): string {
  const lower = label.toLowerCase();
  if (
    lower.includes("bluetooth") ||
    lower.includes("hands-free") ||
    lower.includes("airpods") ||
    lower.includes("buds")
  ) {
    return "BluetoothSCO";
  }
  if (lower.includes("usb")) return "USBAudio";
  if (lower.includes("line in") || lower.includes("line-in")) return "LineIn";
  if (
    lower.includes("headset") ||
    lower.includes("wired") ||
    lower.includes("jack") ||
    lower.includes("external")
  ) {
    return "MicrophoneWired";
  }
  return "MicrophoneBuiltIn";
}

export function defaultMediaRecorderCtor(): WebMediaRecorderCtor | null {
  const ctor = (globalThis as unknown as { MediaRecorder?: WebMediaRecorderCtor }).MediaRecorder;
  return typeof ctor === "function" ? ctor : null;
}

export function defaultMediaDevices(): WebMediaDevices | null {
  const devices = (
    globalThis.navigator as unknown as { mediaDevices?: WebMediaDevices } | undefined
  )?.mediaDevices;
  return devices && typeof devices.getUserMedia === "function" ? devices : null;
}

export async function defaultQueryPermission(): Promise<WebPermissionState | null> {
  const perms = (
    globalThis.navigator as unknown as
      | { permissions?: { query(desc: { name: string }): Promise<{ state: string }> } }
      | undefined
  )?.permissions;
  if (!perms || typeof perms.query !== "function") return null;
  try {
    const status = await perms.query({ name: "microphone" });
    if (status.state === "granted" || status.state === "denied" || status.state === "prompt") {
      return status.state;
    }
  } catch {
    // Safari and some embedded engines reject { name: "microphone" } in Permissions.query.
  }
  return null;
}

export function defaultCreateMeter(stream: WebMediaStream): WebAudioMeter | null {
  const AudioCtx =
    (
      globalThis as {
        AudioContext?: new () => AudioContext;
        webkitAudioContext?: new () => AudioContext;
      }
    ).AudioContext ??
    (globalThis as { webkitAudioContext?: new () => AudioContext }).webkitAudioContext;
  if (typeof AudioCtx !== "function") return null;
  try {
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream as unknown as MediaStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);
    let closed = false;
    return {
      sampleDbfs() {
        if (closed) return MIN_METERING_DBFS;
        analyser.getFloatTimeDomainData(buffer);
        return floatSamplesToDbfs(buffer);
      },
      close() {
        if (closed) return;
        closed = true;
        try {
          source.disconnect();
        } catch {}
        void ctx.close().catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

export function defaultIsForeground(): boolean {
  const doc = (globalThis as { document?: Document }).document;
  return !doc || doc.visibilityState !== "hidden";
}

export function defaultSubscribeVisibilityHidden(onHidden: () => void): () => void {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || typeof doc.addEventListener !== "function") return () => {};
  const handler = () => {
    if (doc.visibilityState === "hidden") onHidden();
  };
  doc.addEventListener("visibilitychange", handler);
  return () => {
    doc.removeEventListener("visibilitychange", handler);
  };
}
