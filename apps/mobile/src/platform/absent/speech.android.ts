import { NativeModuleRegistry } from "@bake-native/core";
import type { SystemSpeech } from "../../../native/system-speech/SystemSpeech.native";
import { createNativeSpeechAdapter } from "./speech-native-adapter";

export type { SpeechOptions, Voice } from "./speech-native-adapter";

const androidSpeech = createNativeSpeechAdapter(() =>
  NativeModuleRegistry.get<SystemSpeech>("SystemSpeech"),
);

export const { speak, resume, pause, stop, getAvailableVoicesAsync } = androidSpeech;
