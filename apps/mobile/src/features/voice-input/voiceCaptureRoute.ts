import { NativeModuleRegistry } from "@bake-native/core";
import { voiceM4aMode } from "@t3tools/shared/speech";
import {
  defaultMediaDevices,
  defaultMediaRecorderCtor,
  resolveAacMp4MimeType,
} from "../../../native/voice-capture/browser-audio";
import { requireOptionalNativeModule } from "../../platform/native-modules";

export const transcriptionModule = requireOptionalNativeModule<{
  decodeRecording?: (uri: string) => Promise<Uint8Array>;
}>("T3VoiceTranscription");
export const hasRecordingDecoder = typeof transcriptionModule?.decodeRecording === "function";
export function hasEnvironmentVoiceCapture() {
  return (
    hasRecordingDecoder ||
    (NativeModuleRegistry.get("VoiceCapture") != null &&
      (import.meta.env.BAKE_TARGET !== "web" ||
        (defaultMediaDevices() !== null &&
          resolveAacMp4MimeType(defaultMediaRecorderCtor()) !== null)))
  );
}

export function transcriptionFormat(
  capabilities: object | undefined,
  cloud: boolean,
  decoder: boolean,
) {
  const mode = voiceM4aMode(capabilities);
  if (mode === "decode" || (mode === "passthrough" && cloud)) return "m4a";
  return decoder ? "pcm" : null;
}
