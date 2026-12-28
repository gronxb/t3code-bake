import {
  ActivityResult,
  type PickedAsset,
  type PickedDocument,
} from "../../native/activity-result/ActivityResult.native";
import type { File } from "./file-system";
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
async function stage(
  directoryName: string,
  picked: PickedAsset | PickedDocument,
  destinations?: File[],
) {
  const { Directory, File, Paths } = await files();
  const directory = new Directory(Paths.cache, directoryName);
  directory.create({ intermediates: true, idempotent: true });
  const name = picked.name ?? "";
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  const copy = new File(directory, encodeURIComponent(`${randomUUID()}.${extension}`));
  if (copy.exists) throw new Error("Picker cache destination already exists.");
  // File.copy indexes its destination before the host can reject the copy.
  destinations?.push(copy);
  await new File(picked.uri).copy(copy);
  return { uri: copy.uri, size: copy.size ?? picked.size };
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
  if (canceled) return { canceled: true, assets: null };
  return {
    canceled: false,
    assets: await Promise.all(
      assets.map(async (asset) => {
        const { uri, size } = await stage(PHOTOS, asset);
        return {
          uri,
          width: asset.width ?? 0,
          height: asset.height ?? 0,
          type: asset.mimeType?.split("/")[0]?.toLowerCase(),
          fileName: asset.name ?? null,
          fileSize: size,
          mimeType: asset.mimeType,
          duration: asset.duration ?? null,
        };
      }),
    ),
  };
}

/** The app removes these copies itself once it has read them (`removeDocumentPickerCacheFiles`). */
export async function getDocumentAsync(options: {
  readonly multiple?: boolean;
  readonly copyToCacheDirectory: true;
}): Promise<DocumentPickerResult> {
  const { canceled, assets } = await ActivityResult.pickDocument({ multiple: options.multiple });
  if (canceled) return { canceled: true, assets: null };
  const destinations: File[] = [];
  const staged = [];
  try {
    for (const asset of assets) {
      const { uri, size } = await stage("DocumentPicker", asset, destinations);
      staged.push({ uri, name: asset.name, size, mimeType: asset.mimeType });
    }
    return { canceled: false, assets: staged };
  } catch (error) {
    for (const copy of destinations) {
      if (copy.exists) copy.delete();
    }
    throw error;
  }
}
