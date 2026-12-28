import type { Int, NativeModule } from "@bake-native/core";

/** Ordered image operation. */
export type PhotoEditKind = "resize" | "crop" | "rotate" | "horizontal" | "vertical";

/** Pixel operations in display orientation, applied in order. */
export interface PhotoEdit {
  kind: PhotoEditKind;
  width?: Int;
  height?: Int;
  originX?: Int;
  originY?: Int;
  degrees?: number;
}

/** Start from one local file or one retained image. Bounds never enlarge a photo. */
export interface PhotoSource {
  uri?: string;
  handle?: string;
  maxWidth?: Int;
  maxHeight?: Int;
}

/** Retained pixels and their exact dimensions. */
export interface PhotoPixels {
  handle: string;
  width: Int;
  height: Int;
}

/** Output location and encoding. */
export interface PhotoOutput {
  uri: string;
  format: string;
  quality: number;
}

/** Transforms for composer attachments. */
export interface PhotoEditor extends NativeModule {
  /** Decode and edit without modifying the source. */
  render(source: PhotoSource, edits: PhotoEdit[]): Promise<PhotoPixels>;
  /** Write a new file at a caller-selected cache URI. Quality is between zero and one. */
  save(handle: string, output: PhotoOutput): Promise<void>;
  /** Drop the retained image. Repeated release is safe. */
  release(handle: string): void;
}

declare module "@bake-native/core" {
  interface NativeModules {
    PhotoEditor: PhotoEditor;
  }
}
