import { videoMimeType } from "@t3tools/shared/video";
import { GENERIC_MIME_TYPES, imageMimeType } from "@t3tools/shared/image";
import { mediaPickerOptions, type LibraryOptions } from "./media-picker-options";
import { temporaryCapture } from "./camera-output";
import { mediaMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import {
  ActivityResult,
  type PickedAsset,
} from "../../native/activity-result/ActivityResult.native";
import { files } from "./files";
import { stagePickerFiles } from "./picker-files";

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

const PHOTOS = "ImagePicker";
const readingPhotos = new Set<AbortSignal>();

export async function launchImageLibraryAsync(options: LibraryOptions): Promise<ImagePickerResult> {
  const { Directory, Paths } = await files();
  // A different composer may still be copying a large selection into its draft.
  for (const lifetime of readingPhotos) {
    if (lifetime.aborted) readingPhotos.delete(lifetime);
  }
  if (readingPhotos.size === 0) {
    const last = new Directory(Paths.cache, PHOTOS);
    if (last.exists) last.delete();
  }

  const { canceled, assets } = await ActivityResult.pickMedia(mediaPickerOptions(options));
  if (!canceled && options.selectionLifetime) readingPhotos.add(options.selectionLifetime);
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

function pickedMediaType(asset: PickedAsset): string | undefined {
  const name = asset.name ?? "";
  const mimeType = asset.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const media = { name, mimeType };
  const known = imageMimeType(media) ?? videoMimeType(media);
  if (known) return known;
  // Windows reports some source files and playlists as video. Respect the shared exclusions.
  if (mimeType.startsWith("video/")) return undefined;
  if (mimeType && !GENERIC_MIME_TYPES.has(mimeType)) return mimeType;
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? mediaMimeTypeFromExtension(name.slice(dot)) : null) ?? (mimeType || undefined);
}

async function stageMedia(
  canceled: boolean,
  assets: PickedAsset[],
  folder: string,
): Promise<ImagePickerResult> {
  if (canceled) return { canceled: true, assets: null };
  return {
    canceled: false,
    assets: (await stagePickerFiles(folder, assets)).map(({ asset, uri, size }) => {
      const mimeType = pickedMediaType(asset);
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
    assets: (await stagePickerFiles("DocumentPicker", assets)).map(({ asset, uri, size }) => ({
      uri,
      name: asset.name,
      size,
      mimeType: asset.mimeType,
    })),
  };
}
