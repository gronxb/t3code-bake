import { requireNativeModule } from "../platform/native-modules";
import { Platform } from "../platform/host-platform";

const LIBRARY_IMAGE_MIME_TYPE = /^image\/(png|jpe?g|gif|webp|heic|heif)$/i;
// Photos only takes the containers AVFoundation reads; Android's MediaStore takes any of these.
const LIBRARY_VIDEO_MIME_TYPE =
  Platform.OS === "ios"
    ? /^video\/(mp4|quicktime|x-m4v)$/i
    : /^video\/(mp4|quicktime|3gpp|webm|x-matroska)$/i;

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

/** Adds a local image or video to Photos on iOS, or to Pictures or Movies on Android, in a folder with the name of the app. */
export async function saveToMediaLibrary(
  uri: string,
  mimeType: string,
  name: string,
): Promise<void> {
  if (import.meta.env.BAKE_TARGET === "web") {
    if (!mediaLibraryKind(mimeType)) throw new Error("Unsupported media type.");
    const { downloadMedia } = await import("../platform/browser-media-save");
    return downloadMedia(uri, baseMimeType(mimeType), name);
  }
  return requireNativeModule<{
    saveToMediaLibrary(uri: string, mimeType: string, name: string): Promise<void>;
  }>("T3NativeControls").saveToMediaLibrary(uri, baseMimeType(mimeType), name);
}
