import type {
  PickedAsset,
  PickedDocument,
} from "../../native/activity-result/ActivityResult.native";
import { randomUUID } from "./crypto";
import { files } from "./files";

/**
 * Copies what a person chose into the app's cache, as upstream's pickers do: the host gives another
 * app's address on Android and the person's own file on a desktop, which the app must never delete.
 */
export async function stagePickerFiles<T extends PickedAsset | PickedDocument>(
  directoryName: string,
  assets: readonly T[],
) {
  try {
    return await copyBatch(directoryName, assets);
  } finally {
    // The browser picker creates a URL per selection, including items after a failed copy.
    if (import.meta.env.BAKE_TARGET === "web" && directoryName !== "Camera") {
      for (const asset of assets) {
        if (asset.uri.startsWith("blob:")) URL.revokeObjectURL(asset.uri);
      }
    }
  }
}

async function copyBatch<T extends PickedAsset | PickedDocument>(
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
      const extension = /\.([a-z0-9]{1,16})$/i.exec(name)?.[1] ?? "bin";
      const copy = new File(directory, `${randomUUID()}.${extension}`);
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
