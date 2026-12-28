import { NativeModuleRegistry } from "@bake-native/core";
import type { SystemSpeech } from "../../../native/system-speech/SystemSpeech.native";
import { createNativeSpeechAdapter } from "./speech-native-adapter";

export type { SpeechOptions, Voice } from "./speech-native-adapter";

const systemSpeech = createNativeSpeechAdapter(
  () => NativeModuleRegistry.get<SystemSpeech>("SystemSpeech"),
  "suspend",
);

export const { speak, resume, pause, stop, getAvailableVoicesAsync } = systemSpeech;
