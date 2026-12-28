import { NativeModuleRegistry } from "@bake-native/core";
import type { MediaLibrary } from "../../native/media-library/MediaLibrary.native";
import { mediaFileName } from "./attachmentFileName";
import { Platform } from "../platform/host-platform";

const LIBRARY_IMAGE_MIME_TYPE = /^image\/(png|jpe?g|gif|webp|heic|heif)$/i;
// Photos only takes the containers AVFoundation reads; Android's MediaStore takes any of these.
const LIBRARY_VIDEO_MIME_TYPE =
  Platform.OS === "ios"
    ? /^video\/(mp4|quicktime|x-m4v)$/i
    : import.meta.env.BAKE_TARGET === "android"
      ? /^video\/(mp4|quicktime|3gpp|webm|x-matroska)$/i
      : /^video\/(mp4|quicktime|x-m4v|3gpp|webm|x-matroska)$/i;

// MIME types are case-insensitive; the native modules pick video or image by prefix.
function baseMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

// Android 9 and older need a storage permission to add media, so they keep the share sheet.
export function mediaLibraryKind(mimeType: string): "image" | "video" | null {
  if (Platform.OS !== "ios" && !(Platform.OS === "android" && Number(Platform.Version) >= 29))
    return null;
  const type = baseMimeType(mimeType);
  if (LIBRARY_IMAGE_MIME_TYPE.test(type)) return "image";
  if (LIBRARY_VIDEO_MIME_TYPE.test(type)) return "video";
  return null;
}

/** A dismissed desktop panel returns false. The caller may dispose the source after this settles. */
export async function saveToMediaLibrary(
  uri: string,
  mimeType: string,
  name: string,
): Promise<boolean> {
  if (!mediaLibraryKind(mimeType)) throw new Error("Unsupported media type.");
  const base = baseMimeType(mimeType);
  const type = base === "image/jpg" ? "image/jpeg" : base;
  if (import.meta.env.BAKE_TARGET === "web") {
    const { downloadMedia } = await import("../platform/browser-media-save");
    downloadMedia(uri, type, name);
    return true;
  }
  const library = NativeModuleRegistry.get<MediaLibrary>("MediaLibrary");
  if (!library) throw new Error("Media saving is unavailable on this device.");
  return library.save(uri, type, mediaFileName(name, type));
}
