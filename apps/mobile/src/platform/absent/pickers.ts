// Changing a picture (turn, crop, make smaller, another format) is not in this version.
import type { ImagePickerResult } from "../pickers";
import { DENIED, NotInThisVersionError } from "./errors";

export const getPendingResultAsync = async (): Promise<ImagePickerResult | null> => null;
export const requestMediaLibraryPermissionsAsync = async (_write?: boolean) => DENIED;
export const UIImagePickerPreferredAssetRepresentationMode = { Current: "current" } as const;
export const VideoExportPreset = { Passthrough: 0 } as const;

export interface ImageRef {
  readonly width: number;
  readonly height: number;
  release(): void;
  saveAsync(options?: {
    readonly format?: string;
    readonly compress?: number;
    readonly base64?: boolean;
  }): Promise<{ uri: string; width: number; height: number; base64?: string }>;
}
export interface ImageManipulatorContext {
  resize(size: { width?: number | null; height?: number | null }): ImageManipulatorContext;
  rotate(degrees: number): ImageManipulatorContext;
  flip(direction: string): ImageManipulatorContext;
  crop(area: object): ImageManipulatorContext;
  renderAsync(): Promise<ImageRef>;
  release(): void;
}
export const SaveFormat = { JPEG: "jpeg", PNG: "png", WEBP: "webp" } as const;
export const FlipType = { Horizontal: "horizontal", Vertical: "vertical" } as const;
export const ImageManipulator = {
  /** `bounds` lets a loader decode a large picture smaller. */
  manipulate(
    _source: string | ImageRef,
    _bounds?: { readonly maxWidth?: number; readonly maxHeight?: number },
  ): ImageManipulatorContext {
    throw new NotInThisVersionError("Changing the size or format of a picture");
  },
};
