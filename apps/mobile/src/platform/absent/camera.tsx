import type { ViewProps } from "@bake-native/react";
import type { Ref } from "react";

import { AbsentPart } from "./AbsentPart";
import { DENIED } from "./errors";
import type { ImageRef } from "./pickers";

export type CameraType = "front" | "back";
export interface CameraMountError {
  readonly message: string;
}
export interface BarcodeScanningResult {
  readonly type: string;
  readonly data: string;
}
export interface CameraViewProps extends Omit<ViewProps, "ref"> {
  readonly ref?: Ref<CameraView>;
  readonly active?: boolean;
  readonly mode?: "picture" | "video";
  readonly mute?: boolean;
  readonly facing?: CameraType;
  readonly videoQuality?: "2160p" | "1080p" | "720p" | "480p" | "4:3";
  readonly responsiveOrientationWhenOrientationLocked?: boolean;
  readonly barcodeScannerSettings?: { readonly barcodeTypes: ReadonlyArray<string> };
  readonly onBarcodeScanned?: (result: BarcodeScanningResult) => void;
  readonly onCameraReady?: () => void;
  readonly onRecordingProgress?: (event: { readonly duration: number }) => void;
  readonly onMountError?: (error: CameraMountError) => void;
}
export interface CameraView {
  takePictureAsync(options: { readonly pictureRef: true }): Promise<ImageRef>;
  takePictureAsync(options?: {
    readonly quality?: number;
  }): Promise<{ uri: string; width: number; height: number }>;
  recordAsync(options?: object): Promise<{ uri: string } | undefined>;
  stopRecording(): void;
}
export function CameraView(_props: CameraViewProps) {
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
