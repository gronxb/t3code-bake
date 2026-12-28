import type {
  PhotoEdit,
  PhotoEditor,
  PhotoPixels,
  PhotoSource,
} from "../../native/photo-editor/PhotoEditor.native";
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

type Bounds = Pick<PhotoSource, "maxWidth" | "maxHeight">;
type Save = (
  editor: PhotoEditor,
  pixels: PhotoPixels,
  options: Parameters<ImageRef["saveAsync"]>[0],
) => ReturnType<ImageRef["saveAsync"]>;

function integer(value: unknown, minimum = 1): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > 2147483647
  ) {
    throw new RangeError("Invalid photo dimensions.");
  }
  return value;
}

export function createPhotoManipulator(getEditor: () => PhotoEditor, save: Save) {
  const refs = new WeakMap<ImageRef, { editor: PhotoEditor; pixels: PhotoPixels }>();
  function retain(editor: PhotoEditor, pixels: PhotoPixels): ImageRef {
    const ref: ImageRef = {
      width: pixels.width,
      height: pixels.height,
      release() {
        if (refs.delete(ref)) editor.release(pixels.handle);
      },
      async saveAsync(options) {
        if (!refs.has(ref)) throw new Error("Photo has been released.");
        return save(editor, pixels, options);
      },
    };
    refs.set(ref, { editor, pixels });
    return ref;
  }

  return {
    manipulate(source: string | ImageRef, bounds?: Bounds): ImageManipulatorContext {
      const edits: PhotoEdit[] = [];
      let released = false;
      const append = (edit: PhotoEdit) => {
        if (released) throw new Error("Photo editor has been released.");
        edits.push(edit);
        return context;
      };
      const context: ImageManipulatorContext = {
        resize({ width, height }) {
          if (width == null && height == null) throw new Error("Missing photo size.");
          return append({
            kind: "resize",
            ...(width == null ? {} : { width: integer(width) }),
            ...(height == null ? {} : { height: integer(height) }),
          });
        },
        rotate(degrees) {
          if (!Number.isFinite(degrees)) throw new RangeError("Invalid photo rotation.");
          return append({ kind: "rotate", degrees });
        },
        flip(kind) {
          if (kind !== "horizontal" && kind !== "vertical")
            throw new Error("Unknown flip direction.");
          return append({ kind });
        },
        crop(area) {
          const { originX, originY, width, height } = area as Record<string, unknown>;
          return append({
            kind: "crop",
            originX: integer(originX, 0),
            originY: integer(originY, 0),
            width: integer(width),
            height: integer(height),
          });
        },
        async renderAsync() {
          if (released) throw new Error("Photo editor has been released.");
          const previous = typeof source === "string" ? undefined : refs.get(source);
          if (typeof source !== "string" && !previous)
            throw new Error("Unknown or released photo.");
          const editor = previous?.editor ?? getEditor();
          const input: PhotoSource =
            typeof source === "string" ? { uri: source } : { handle: previous!.pixels.handle };
          if (bounds?.maxWidth != null) input.maxWidth = integer(bounds.maxWidth);
          if (bounds?.maxHeight != null) input.maxHeight = integer(bounds.maxHeight);
          return retain(editor, await editor.render(input, edits.slice()));
        },
        release() {
          released = true;
          edits.length = 0;
        },
      };
      return context;
    },
  };
}
