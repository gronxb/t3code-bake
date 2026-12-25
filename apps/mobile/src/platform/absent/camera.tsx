import type { ViewProps } from "@bake-native/react";
import type { Ref } from "react";

import { AbsentPart } from "./AbsentPart";
import { DENIED } from "./errors";

export type CameraType = "front" | "back";
export interface CameraView {
  takePictureAsync(options?: object): Promise<{ uri: string; width: number; height: number }>;
  recordAsync(options?: object): Promise<{ uri: string } | undefined>;
  stopRecording(): void;
}
export function CameraView(
  _props: ViewProps & { readonly ref?: Ref<CameraView>; readonly [prop: string]: any },
) {
  return <AbsentPart name="Camera" />;
}
export const useCameraPermissions = () =>
  [DENIED as typeof DENIED | null, async () => DENIED] as const;
export const Camera = {
  getCameraPermissionsAsync: async () => DENIED,
  requestCameraPermissionsAsync: async () => DENIED,
  getMicrophonePermissionsAsync: async () => DENIED,
  requestMicrophonePermissionsAsync: async () => DENIED,
};
