import { registerWebModule } from "@bake-native/core";
import { readPhotoBlob, writePhotoBlob } from "../file-system/FileSystem.web";
import type { PhotoEdit, PhotoEditor } from "./PhotoEditor.native";

type Pixels = HTMLCanvasElement | ImageBitmap;

function draw(width: number, height: number, paint: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Cannot allocate a photo canvas.");
  context.imageSmoothingQuality = "high";
  paint(context);
  return canvas;
}

function dimension(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid photo size.");
  return value;
}

function fit(image: Pixels, width?: number, height?: number) {
  const scale = Math.min(
    1,
    dimension(width ?? image.width) / image.width,
    dimension(height ?? image.height) / image.height,
  );
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  return draw(w, h, (ctx) => ctx.drawImage(image, 0, 0, w, h));
}

function editPhoto(image: HTMLCanvasElement, edit: PhotoEdit) {
  const { width: w, height: h } = image;
  switch (edit.kind) {
    case "resize":
      return fit(image, edit.width, edit.height);
    case "crop": {
      const { originX: x, originY: y, width, height } = edit;
      if (
        x == null ||
        y == null ||
        width == null ||
        height == null ||
        !Number.isSafeInteger(x) ||
        !Number.isSafeInteger(y) ||
        x < 0 ||
        y < 0 ||
        x + dimension(width) > w ||
        y + dimension(height) > h
      )
        throw new Error("Invalid crop.");
      return draw(width, height, (ctx) =>
        ctx.drawImage(image, x, y, width, height, 0, 0, width, height),
      );
    }
    case "horizontal":
    case "vertical":
      return draw(w, h, (ctx) => {
        if (edit.kind === "horizontal") ctx.setTransform(-1, 0, 0, 1, w, 0);
        else ctx.setTransform(1, 0, 0, -1, 0, h);
        ctx.drawImage(image, 0, 0);
      });
    case "rotate": {
      if (edit.degrees == null || !Number.isFinite(edit.degrees))
        throw new Error("Invalid rotation.");
      const angle = ((edit.degrees % 360) * Math.PI) / 180;
      const c = Math.abs(Math.cos(angle)),
        s = Math.abs(Math.sin(angle));
      const width = Math.ceil(w * c + h * s - 1e-9),
        height = Math.ceil(h * c + w * s - 1e-9);
      return draw(width, height, (ctx) => {
        ctx.translate(width / 2, height / 2);
        ctx.rotate(angle);
        ctx.drawImage(image, -w / 2, -h / 2);
      });
    }
  }
}

const photos = new Map<string, HTMLCanvasElement>();
let nextHandle = 0;
function retained(handle: string) {
  const image = photos.get(handle);
  if (!image) throw new Error("Unknown photo handle.");
  return image;
}

const web: PhotoEditor = {
  async render(source, edits) {
    let image: HTMLCanvasElement;
    if (source.uri != null && source.handle == null) {
      const bitmap = await createImageBitmap(readPhotoBlob(source.uri), {
        imageOrientation: "from-image",
      });
      try {
        image = fit(bitmap, source.maxWidth, source.maxHeight);
      } finally {
        bitmap.close();
      }
    } else if (source.handle != null && source.uri == null) {
      const previous = retained(source.handle);
      image =
        source.maxWidth == null && source.maxHeight == null
          ? previous
          : fit(previous, source.maxWidth, source.maxHeight);
    } else throw new Error("Expected one photo source.");
    for (const edit of edits) image = editPhoto(image, edit);
    const handle = String(++nextHandle);
    photos.set(handle, image);
    return { handle, width: image.width, height: image.height };
  },
  async save(handle, output) {
    const image = retained(handle);
    if (
      !["jpeg", "png", "webp"].includes(output.format) ||
      !(output.quality >= 0 && output.quality <= 1)
    )
      throw new Error("Invalid photo encoding.");
    const type = "image/" + output.format;
    const blob = await new Promise<Blob | null>((resolve) =>
      image.toBlob(resolve, type, output.quality),
    );
    if (!blob || blob.type !== type || !blob.size) throw new Error("Cannot encode photo.");
    await writePhotoBlob(output.uri, blob);
  },
  release(handle) {
    photos.delete(handle);
  },
};

registerWebModule("PhotoEditor", web);
