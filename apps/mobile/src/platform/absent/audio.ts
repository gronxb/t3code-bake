import { useSyncExternalStore } from "react";
import type { AudioPlayer } from "../audio-output";
import type { AudioStatus } from "../audio-status";
import { absent, DENIED, NO_SUBSCRIPTION, NotInThisVersionError } from "./errors";

export { AudioPlayer, createAudioPlayer } from "../audio-output";
export type { AudioStatus } from "../audio-status";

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

export function useAudioPlayerStatus(player: AudioPlayer): AudioStatus {
  return useSyncExternalStore(
    (notify) => player.addListener("playbackStatusUpdate", notify).remove,
    () => player.currentStatus,
    () => player.currentStatus,
  );
}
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
