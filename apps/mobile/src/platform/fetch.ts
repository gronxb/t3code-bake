import { FileSystem } from "../../native/file-system/FileSystem.native";

/** `fetch`, which also reads the app's own `file://` addresses, as Expo's does. */
export async function fetch(input: string, options?: RequestInit): Promise<Response> {
  if (!input.startsWith("file:")) return globalThis.fetch(input, options);
  const text = await FileSystem.readAsString(input, { encoding: "base64" });
  return new Response(Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0)));
}
