import { fileUri, parentUri } from "./file-index";

/** Only files created by the mobile capture handlers belong to the app. */
export function temporaryCapture(uri: string, cache: string, temp: string) {
  if (!uri.startsWith("file:")) return null;
  const path = fileUri(uri);
  const android = fileUri(cache, "camera-output") + "/";
  if (path.startsWith(android) && /^capture-[0-9]+\.(jpg|mp4)$/.test(path.slice(android.length)))
    return path;
  const ios = fileUri(temp) + "/";
  if (
    path.startsWith(ios) &&
    /^capture-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/(?:photo\.jpg|video\.(?:mov|mp4|m4v))$/i.test(
      path.slice(ios.length),
    )
  )
    return parentUri(path);
  return null;
}
