import { useSyncExternalStore } from "react";
import type { AudioPlayer } from "../audio-output";
import type { AudioStatus } from "../audio-status";
import { AudioRecorder, voiceCapture } from "../voice-recorder";
import { DENIED } from "./errors";

export { AudioPlayer, createAudioPlayer } from "../audio-output";
export type { AudioStatus } from "../audio-status";

export type {
  AudioRecorder,
  RecordingOptions,
  RecordingInput,
  RecordingStatus,
  RecorderState,
} from "../voice-recorder";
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
async function permission(request: boolean): Promise<typeof DENIED> {
  const capture = voiceCapture();
  if (!capture) return DENIED;
  const { granted, canAskAgain } = await capture.permission(request);
  return {
    granted,
    canAskAgain,
    status: granted ? "granted" : canAskAgain ? "undetermined" : "denied",
    expires: "never",
  };
}
export const getRecordingPermissionsAsync = () => permission(false);
export const requestRecordingPermissionsAsync = () => permission(true);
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
