// Sound and recording are not in this version: a recorder refuses, a player reports an error.
import { absent, DENIED, NO_SUBSCRIPTION, NotInThisVersionError } from "./errors";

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
export interface AudioStatus {
  readonly playing: boolean;
  readonly isLoaded: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly didJustFinish: boolean;
  readonly playbackState: string;
  readonly isBuffering: boolean;
  readonly reasonForWaitingToPlay: string;
  readonly timeControlStatus: string;
  readonly error: string | null;
}
const SILENT: AudioStatus = {
  playing: false,
  isLoaded: false,
  currentTime: 0,
  duration: 0,
  didJustFinish: false,
  playbackState: "failed",
  isBuffering: false,
  reasonForWaitingToPlay: "",
  timeControlStatus: "paused",
  error: new NotInThisVersionError("Sound").message,
};

class AudioRecorder {
  readonly id = 0;
  readonly uri: string | null = null;
  readonly currentTime = 0;
  readonly isRecording = false;
  constructor(readonly options: RecordingOptions) {}
  prepareToRecordAsync: () => Promise<void> = absent("Voice recording");
  record(_options?: unknown): void {
    throw new NotInThisVersionError("Voice recording");
  }
  pause(): void {}
  stop = async (): Promise<void> => {};
  release(): void {}
  getStatus(): RecorderState {
    return {
      canRecord: false,
      isRecording: false,
      durationMillis: 0,
      mediaServicesDidReset: false,
      url: null,
    };
  }
  getAvailableInputs(): ReadonlyArray<RecordingInput> {
    return [];
  }
  setInput: (uid: string) => Promise<void> = absent("Choosing a microphone");
  addListener(_name: "recordingStatusUpdate", _listener: (status: RecordingStatus) => void) {
    return NO_SUBSCRIPTION;
  }
}
export type { AudioRecorder };

export const AudioModule = {
  AudioRecorder,
  setAudioSessionOwner: undefined as ((owned: boolean) => void) | undefined,
};

export class AudioPlayer {
  readonly id = 0;
  currentTime = 0;
  readonly duration = 0;
  readonly playing = false;
  readonly isLoaded = false;
  readonly playbackRate: number = 1;
  readonly currentStatus = SILENT;
  play(): void {}
  pause(_deactivateSession?: boolean): void {}
  remove(): void {}
  release(): void {}
  replace(_source: unknown): void {}
  seekTo = async (_seconds: number): Promise<void> => {};
  setPlaybackRate(_rate: number, _pitch?: string): void {}
  setActiveForLockScreen(..._arguments: ReadonlyArray<unknown>): void {}
  clearLockScreenControls(): void {}
  /** Tells the error once, so nobody waits for the end of a sound that never starts. */
  addListener(_name: "playbackStatusUpdate", listener: (status: AudioStatus) => void) {
    let subscribed = true;
    queueMicrotask(() => {
      if (subscribed) listener(SILENT);
    });
    return {
      remove() {
        subscribed = false;
      },
    };
  }
}
export const createAudioPlayer = (_source?: unknown, _options?: unknown) => new AudioPlayer();
export const useAudioPlayerStatus = (_player: AudioPlayer): AudioStatus => SILENT;
export const setAudioModeAsync = async (_mode: object): Promise<void> => {};
export const setIsAudioActiveAsync = async (_active: boolean): Promise<void> => {};
export const getRecordingPermissionsAsync = async () => DENIED;
export const requestRecordingPermissionsAsync = async () => DENIED;
export const RecordingPresets = {
  HIGH_QUALITY: {
    extension: ".m4a",
    sampleRate: 44_100,
    numberOfChannels: 2,
    bitRate: 128_000,
    android: {},
    ios: {},
  },
};
