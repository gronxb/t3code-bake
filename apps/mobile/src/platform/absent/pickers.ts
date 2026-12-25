// Choosing photos and files, and changing a picture, are not in this version.
import { absent, DENIED, NotInThisVersionError } from "./errors";

interface PickedImage {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  readonly type?: string;
  readonly fileName?: string | null;
  readonly fileSize?: number;
  readonly mimeType?: string;
  readonly duration?: number | null;
  readonly base64?: string | null;
  readonly assetId?: string | null;
}
export type ImagePickerResult =
  | { readonly canceled: true; readonly assets: null }
  | { readonly canceled: false; readonly assets: Array<PickedImage> };
export type DocumentPickerResult =
  | { readonly canceled: true; readonly assets: null }
  | {
      readonly canceled: false;
      readonly assets: Array<{ uri: string; name: string; size?: number; mimeType?: string }>;
    };
export const launchImageLibraryAsync: (options?: object) => Promise<ImagePickerResult> =
  absent("Choosing a photo");
export const launchCameraAsync: (options?: object) => Promise<ImagePickerResult> =
  absent("The camera");
export const getDocumentAsync: (options?: object) => Promise<DocumentPickerResult> =
  absent("Choosing a file");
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
    throw new NotInThisVersionError("Changing a picture");
  },
};
