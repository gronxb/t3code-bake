import { NativeModuleRegistry } from "@bake-native/core";
import type { PhotoEditor } from "../../../native/photo-editor/PhotoEditor.native";
import { files } from "../files";
import { createPhotoManipulator } from "../photo-manipulator";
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
export const ImageManipulator = createPhotoManipulator(
  () => {
    const editor = NativeModuleRegistry.get<PhotoEditor>("PhotoEditor");
    if (!editor) throw new NotInThisVersionError("Changing the size or format of a picture");
    return editor;
  },
  async (editor, pixels, options) => {
    const format = options?.format ?? SaveFormat.JPEG;
    if (format !== "jpeg" && format !== "png" && format !== "webp")
      throw new Error("Unknown photo format.");
    const quality = options?.compress ?? 1;
    if (!Number.isFinite(quality) || quality < 0 || quality > 1)
      throw new RangeError("Invalid photo quality.");
    const { uuidv4 } = await import("../../lib/uuid");
    const { File, Paths } = await files();
    const file = new File(Paths.cache, "photo-" + uuidv4() + "." + format);
    await file.writeFromHost((uri) => editor.save(pixels.handle, { uri, format, quality }));
    try {
      return {
        uri: file.uri,
        width: pixels.width,
        height: pixels.height,
        ...(options?.base64 ? { base64: await file.base64() } : {}),
      };
    } catch (error) {
      file.delete();
      throw error;
    }
  },
);
