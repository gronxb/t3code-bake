import { cachedFileSnapshot } from "../../native/file-system/FileSystem.web";
import type { fileSnapshot as nativeSnapshot } from "./file-snapshot";

export const fileSnapshot: typeof nativeSnapshot = async (file, settled) => {
  await settled();
  return cachedFileSnapshot(file.uri);
};
