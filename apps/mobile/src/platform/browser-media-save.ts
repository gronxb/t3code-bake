import { readPhotoBlob } from "../../native/file-system/FileSystem.web";
import { mediaFileName } from "../lib/attachmentFileName";

export function downloadMedia(uri: string, type: string, name: string) {
  const blob = readPhotoBlob(uri);
  if (!blob.size) throw new Error("The media file is empty.");
  const link = document.createElement("a");
  link.download = mediaFileName(name, type);
  const url = URL.createObjectURL(blob.slice(0, blob.size, type));
  try {
    link.href = url;
    link.click();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  // The preview can be disposed immediately. Keep its snapshot until the browser starts reading.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
