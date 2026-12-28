import { AttachmentAudio } from "../../native/attachment-audio/AttachmentAudio.native";
import type { AudioSource } from "./audio-status";
import { AudioPlayer } from "./native-audio-player";

export { AudioPlayer };
export function createAudioPlayer(source?: AudioSource, options?: { updateInterval?: number }) {
  return new AudioPlayer(AttachmentAudio, source, options?.updateInterval);
}
