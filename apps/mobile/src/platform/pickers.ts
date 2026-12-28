import { temporaryCapture } from "./camera-output";
import { mediaMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import {
  ActivityResult,
  type PickedAsset,
  type PickedDocument,
} from "../../native/activity-result/ActivityResult.native";
import { files } from "./files";
import { randomUUID } from "./crypto";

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

/**
 * Copies what a person chose into the app's cache, as upstream's pickers do: the host gives another
 * app's address on Android and the person's own file on a desktop, which the app must never delete.
 */
async function stageBatch<T extends PickedAsset | PickedDocument>(
  directoryName: string,
  assets: readonly T[],
) {
  const { Directory, File, Paths } = await files();
  const directory = new Directory(Paths.cache, directoryName);
  const destinations = [];
  const staged = [];
  try {
    directory.create({ intermediates: true, idempotent: true });
    for (const asset of assets) {
      const name = asset.name ?? "";
      const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
      const copy = new File(directory, encodeURIComponent(`${randomUUID()}.${extension}`));
      if (copy.exists) throw new Error("Picker cache destination already exists.");
      // File.copy indexes its destination before the host can reject the copy.
      destinations.push(copy);
      await new File(asset.uri).copy(copy);
      staged.push({ asset, uri: copy.uri, size: copy.size ?? asset.size });
    }
    return staged;
  } catch (error) {
    for (const copy of destinations) {
      if (copy.exists) copy.delete();
    }
    throw error;
  }
}

const PHOTOS = "ImagePicker";

export async function launchImageLibraryAsync(options: {
  readonly mediaTypes: ReadonlyArray<"images" | "videos">;
  readonly allowsMultipleSelection?: boolean;
  readonly selectionLimit?: number;
  readonly [option: string]: unknown;
}): Promise<ImagePickerResult> {
  // The copies of the last choice are in the draft's own folder by now. No system empties a desktop's cache.
  const { Directory, Paths } = await files();
  const last = new Directory(Paths.cache, PHOTOS);
  if (last.exists) last.delete();

  const { canceled, assets } = await ActivityResult.pickMedia({
    kind: options.mediaTypes.includes("videos") ? "all" : "images",
    multiple: options.allowsMultipleSelection,
    selectionLimit: options.selectionLimit,
  });
  return stageMedia(canceled, assets, PHOTOS);
}

export async function captureFromCamera(kind: "photo" | "video"): Promise<ImagePickerResult> {
  const { canceled, assets } = await ActivityResult.captureMedia({ kind, quality: 0.9 });
  try {
    return await stageMedia(canceled, assets, "Camera");
  } finally {
    const { FileSystem } = await import("../../native/file-system/FileSystem.native");
    for (const { uri } of assets) {
      if (uri.startsWith("blob:")) {
        if (import.meta.env.BAKE_TARGET === "web") URL.revokeObjectURL(uri);
        continue;
      }
      const output = temporaryCapture(uri, FileSystem.cacheDirectory, FileSystem.tempDirectory);
      if (output)
        await FileSystem.delete(output, { idempotent: true }).catch((error) =>
          console.warn("Could not remove camera output", error),
        );
    }
  }
}

async function stageMedia(
  canceled: boolean,
  assets: PickedAsset[],
  folder: string,
): Promise<ImagePickerResult> {
  if (canceled) return { canceled: true, assets: null };
  return {
    canceled: false,
    assets: (await stageBatch(folder, assets)).map(({ asset, uri, size }) => {
      // A provider can supply a display name without a MIME type, even for a local JPEG.
      const name = asset.name ?? "";
      const dot = name.lastIndexOf(".");
      const mimeType =
        asset.mimeType?.trim() ||
        (dot > 0 ? mediaMimeTypeFromExtension(name.slice(dot)) : null) ||
        undefined;
      return {
        uri,
        width: asset.width ?? 0,
        height: asset.height ?? 0,
        type: mimeType?.split("/")[0]?.toLowerCase(),
        fileName: asset.name ?? null,
        fileSize: size,
        mimeType,
        duration: asset.duration ?? null,
      };
    }),
  };
}

/** The app removes these copies itself once it has read them (`removeDocumentPickerCacheFiles`). */
export async function getDocumentAsync(options: {
  readonly multiple?: boolean;
  readonly copyToCacheDirectory: true;
}): Promise<DocumentPickerResult> {
  const { canceled, assets } = await ActivityResult.pickDocument({ multiple: options.multiple });
  if (canceled) return { canceled: true, assets: null };
  return {
    canceled: false,
    assets: (await stageBatch("DocumentPicker", assets)).map(({ asset, uri, size }) => ({
      uri,
      name: asset.name,
      size,
      mimeType: asset.mimeType,
    })),
  };
}
