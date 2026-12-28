import { NativeModuleRegistry } from "@bake-native/core";
import type { VoiceCapture } from "../../native/voice-capture/VoiceCapture.native";
import { NotInThisVersionError } from "./absent/errors";
import { files } from "./files";
export interface RecordingOptions {
  readonly extension: string;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly bitRate: number;
  readonly isMeteringEnabled?: boolean;
}
export interface RecorderState {
  readonly canRecord: boolean;
  readonly isRecording: boolean;
  readonly durationMillis: number;
  readonly mediaServicesDidReset: boolean;
  readonly metering?: number;
  readonly url: string | null;
}
export interface RecordingStatus {
  readonly id: number;
  readonly isFinished: boolean;
  readonly hasError: boolean;
  readonly error: string | null;
  readonly url: string | null;
  readonly mediaServicesDidReset?: boolean;
}
export interface RecordingInput {
  readonly uid: string;
  readonly name: string;
  readonly type: string;
}
type Output = {
  readonly uri: string;
  indexHostRecording(): Promise<void>;
};
interface Capture {
  readonly id: string;
  readonly host: VoiceCapture;
  readonly file: Output;
  startedAt: number;
  elapsed: number;
  unsubscribe?: () => void;
  phase: "preparing" | "ready" | "recording" | "paused" | "finishing";
}

let nextRecorder = 0;
export class AudioRecorder {
  readonly id = ++nextRecorder;
  private sequence = 0;
  private current: Capture | null = null;
  private stopped: Promise<void> | undefined;
  private released = false;
  private inputs: RecordingInput[] = [];
  private readonly listeners = new Set<(event: RecordingStatus) => void>();
  private duration = 0;
  private level: number | undefined;
  uri: string | null = null;

  constructor(
    readonly options: RecordingOptions,
    private readonly lookup = voiceCapture,
    private readonly destination: () => Promise<Output> = recordingFile,
    private readonly now = () => performance.now(),
  ) {}

  get currentTime() {
    return this.durationMillis / 1000;
  }
  // A short clip may be submitted before the first native meter tick.
  private get durationMillis() {
    const capture = this.current;
    if (this.duration > 0 || !capture) return this.duration;
    const active = capture.phase === "recording" ? Math.max(0, this.now() - capture.startedAt) : 0;
    return Math.round(capture.elapsed + active);
  }
  get isRecording() {
    return this.current?.phase === "recording";
  }

  private close(capture: Capture) {
    if (this.current !== capture) return;
    this.current = null;
    if (capture.phase !== "finishing") this.uri = null;
    this.inputs = [];
    capture.unsubscribe?.();
    capture.host.discard(capture.id);
  }

  private notify(error: string | null) {
    const status = {
      id: this.id,
      isFinished: true,
      hasError: error !== null,
      error,
      url: this.uri,
    };
    for (const listener of this.listeners) listener(status);
  }

  async prepareToRecordAsync() {
    const host = this.lookup();
    if (!host) throw new NotInThisVersionError("Voice recording");
    if (this.released || this.current) throw new Error("Recorder is not available.");
    const id = this.id + "-" + ++this.sequence;
    this.stopped = undefined;
    this.uri = null;
    this.duration = 0;
    this.level = undefined;
    const file = await this.destination();
    if (this.released || id !== this.id + "-" + this.sequence)
      throw new Error("Recording was canceled.");
    const capture: Capture = { id, host, file, phase: "preparing", startedAt: 0, elapsed: 0 };
    this.current = capture;
    try {
      capture.unsubscribe = host.onProgress((event) => {
        if (this.current !== capture || event.id !== id) return;
        this.duration = Math.max(this.duration, event.durationMillis);
        if (this.options.isMeteringEnabled) this.level = event.metering;
        if (event.error && capture.phase !== "finishing") {
          this.close(capture);
          this.notify(event.error);
        }
      });
      const devices = await host.prepare(id, {
        channels: this.options.numberOfChannels,
        sampleRate: this.options.sampleRate,
        bitRate: this.options.bitRate,
      });
      if (this.current !== capture) {
        host.discard(id);
        throw new Error("Recording was canceled.");
      }
      this.uri = file.uri;
      this.inputs = devices.map(({ uid, name, kind }) => ({ uid, name, type: kind }));
      capture.phase = "ready";
    } catch (error) {
      this.close(capture);
      throw error;
    }
  }

  record(_options?: unknown) {
    const capture = this.current;
    if (!capture) {
      if (!this.lookup()) throw new NotInThisVersionError("Voice recording");
      throw new Error("Prepare the recorder first.");
    }
    if (capture.phase !== "ready" && capture.phase !== "paused") return;
    capture.startedAt = this.now();
    capture.phase = "recording";
    try {
      capture.host.start(capture.id);
    } catch (error) {
      this.close(capture);
      throw error;
    }
  }

  pause() {
    const capture = this.current;
    if (capture?.phase !== "recording") return;
    capture.host.pause(capture.id);
    capture.elapsed += Math.max(0, this.now() - capture.startedAt);
    capture.phase = "paused";
  }

  stop(): Promise<void> {
    if (this.stopped) return this.stopped;
    const capture = this.current;
    if (!capture || capture.phase === "preparing" || capture.phase === "ready") {
      this.sequence++;
      if (capture) this.close(capture);
      this.uri = null;
      return Promise.resolve();
    }
    this.duration = this.durationMillis;
    capture.phase = "finishing";
    this.stopped = this.finish(capture);
    return this.stopped;
  }

  private async finish(capture: Capture) {
    try {
      await capture.host.finish(capture.id, capture.file.uri);
      await capture.file.indexHostRecording();
    } catch (error) {
      this.close(capture);
      this.uri = null;
      throw error;
    }
    this.close(capture);
    this.notify(null);
  }

  release() {
    this.released = true;
    this.listeners.clear();
    if (this.current && this.current.phase !== "finishing") this.close(this.current);
  }

  getStatus(): RecorderState {
    return {
      canRecord:
        this.current?.phase === "ready" || this.current?.phase === "paused" || this.isRecording,
      isRecording: this.isRecording,
      durationMillis: this.durationMillis,
      mediaServicesDidReset: false,
      ...(this.level !== undefined ? { metering: this.level } : {}),
      url: this.uri,
    };
  }
  getAvailableInputs(): ReadonlyArray<RecordingInput> {
    return this.inputs;
  }
  async setInput(uid: string) {
    const capture = this.current;
    if (capture?.phase !== "ready") throw new Error("Prepare the recorder first.");
    await capture.host.selectInput(capture.id, uid);
  }
  addListener(_name: "recordingStatusUpdate", listener: (status: RecordingStatus) => void) {
    this.listeners.add(listener);
    return {
      remove: () => {
        this.listeners.delete(listener);
      },
    };
  }
}

export function voiceCapture() {
  return NativeModuleRegistry.get<VoiceCapture>("VoiceCapture");
}

async function recordingFile() {
  const { File, Paths } = await files();
  const { uuidv4 } = await import("../lib/uuid");
  return new File(Paths.cache, "voice-" + uuidv4() + ".m4a");
}
