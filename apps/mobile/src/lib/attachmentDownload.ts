import type { DocumentViewer } from "../../native/document-viewer/DocumentViewer.native";
import { files } from "../platform/files";
import type { ChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import * as Schema from "effect/Schema";
import type { Directory, File as ExpoFile } from "../platform/file-system";
import type { SharingOptions } from "../platform/absent/sharing";
import { type M, getMessages, msg } from "gt-react";

import { beginForegroundHandoff } from "./foreground-handoff";
import { downloadFileName } from "./attachmentFileName";
import { uuidv4 } from "./uuid";

const ATTACHMENT_DOWNLOAD_DIRECTORY = "t3-attachment-downloads";
const DOWNLOAD_RETENTION_MS = 24 * 60 * 60_000;
const DOWNLOAD_DIRECTORY_NAME = /^(\d+)-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const activeDirectories = new Set<string>();

function removeDownloadDirectory(directory: Directory): void {
  try {
    if (directory.exists) {
      directory.delete();
    }
  } catch (error) {
    console.warn("[attachment-downloads] could not remove a cached file", error);
  }
}

function hexDigit(byte: number): number {
  if (byte >= 48 && byte <= 57) return byte - 48;
  if (byte >= 65 && byte <= 70) return byte - 55;
  if (byte >= 97 && byte <= 102) return byte - 87;
  return -1;
}

// Decode octets in place: arbitrary media bytes need not form valid UTF-8.
function decodeMediaBytes(payload: string): Uint8Array {
  const bytes = new TextEncoder().encode(payload);
  let written = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 37 && i + 2 < bytes.length) {
      const high = hexDigit(bytes[i + 1]!);
      const low = hexDigit(bytes[i + 2]!);
      if (high >= 0 && low >= 0) {
        bytes[written++] = high * 16 + low;
        i += 2;
        continue;
      }
    }
    bytes[written++] = bytes[i]!;
  }
  return bytes.subarray(0, written);
}

type AttachmentFileMetadata = Pick<ChatFileAttachment, "name" | "mimeType">;

export interface AttachmentPreviewFile {
  readonly uri: string;
  readonly share: (signal: AbortSignal, sourceIdentifier?: string) => Promise<void>;
  readonly dispose: () => void;
}

async function availableSharing(signal: AbortSignal) {
  if (signal.aborted) return null;
  const Sharing = await import("../platform/absent/sharing");
  const canShare = await Sharing.isAvailableAsync();
  if (signal.aborted) return null;
  if (!canShare) {
    throw new Error(
      (await getMessages())(msg("Saving and sharing files is unavailable on this device.")),
    );
  }
  return Sharing;
}

async function createCachedAttachmentFile(attachment: AttachmentFileMetadata) {
  const { Directory, File, Paths } = await files();
  const cache = new Directory(Paths.cache, ATTACHMENT_DOWNLOAD_DIRECTORY);
  cache.create({ idempotent: true, intermediates: true });
  const now = Date.now();
  try {
    for (const entry of cache.list()) {
      const match = DOWNLOAD_DIRECTORY_NAME.exec(entry.name);
      if (
        entry instanceof Directory &&
        match &&
        Number(match[1]) < now - DOWNLOAD_RETENTION_MS &&
        !activeDirectories.has(entry.uri)
      ) {
        removeDownloadDirectory(entry);
      }
    }
  } catch (error) {
    console.warn("[attachment-downloads] could not inspect cached files", error);
  }

  const directory = new Directory(cache, `${now}-${uuidv4()}`);
  directory.create();
  let file: InstanceType<typeof File>;
  try {
    // File accepts URI segments. A literal %20 in an attachment name must stay three characters.
    file = new File(
      directory,
      encodeURIComponent(downloadFileName(attachment.name, attachment.mimeType)),
    );
  } catch (error) {
    removeDownloadDirectory(directory);
    throw error;
  }
  activeDirectories.add(directory.uri);
  let disposed = false;
  let shared = false;
  let sharing = false;
  const release = () => {
    if (!disposed || sharing) return;
    activeDirectories.delete(directory.uri);
    // A receiver can still be reading after Android's chooser returns.
    if (!shared) removeDownloadDirectory(directory);
  };
  const preview: AttachmentPreviewFile = {
    uri: file.uri,
    dispose: () => {
      disposed = true;
      release();
    },
    share: async (signal, sourceIdentifier) => {
      if (disposed || sharing || signal.aborted) return;
      sharing = true;
      try {
        const Sharing = await availableSharing(signal);
        if (Sharing === null || disposed) return;
        const endHandoff = beginForegroundHandoff();
        try {
          const options: SharingOptions = {
            mimeType: attachment.mimeType.split(";", 1)[0]?.trim() || "application/octet-stream",
            dialogTitle: attachment.name,
          };
          if (sourceIdentifier) {
            const { shareFileFromSource } = await import("./shareFileFromSource");
            if (signal.aborted || disposed) return;
            await shareFileFromSource(file.uri, options, sourceIdentifier);
          } else {
            await Sharing.shareAsync(file.uri, options);
          }
          shared = true;
        } catch (cause) {
          if (!signal.aborted) {
            throw new Error(
              (await getMessages())(msg("Could not open the share sheet. Try again.")),
              { cause },
            );
          }
        } finally {
          endHandoff();
        }
      } finally {
        sharing = false;
        release();
      }
    },
  };
  return {
    file,
    preview,
    retainAfterHandoff: () => {
      shared = true;
    },
  };
}

export function nativeViewerErrorMessage(cause: unknown, m: M): string {
  const text = cause instanceof Error ? cause.message : String(cause);
  return /ActivityNotFound|no app available to handle document viewer|cannot be previewed/i.test(
    text,
  )
    ? m(msg("No app on this device can show this format. Save or share it to open it elsewhere."))
    : m(msg("The file could not be opened. Check the connection and try again."));
}

/**
 * The response is not the file its URL names: a forge's page about that file, or an HTTP error from
 * a site that wants the browser's login.
 */
export class FileResponseMismatchError extends Schema.TaggedError<FileResponseMismatchError>()(
  "FileResponseMismatchError",
  { message: Schema.String },
) {}

const isFileResponseMismatchError = Schema.is(FileResponseMismatchError);

/** Native code reports it by message: the iOS viewer, and expo-file-system for an HTTP error. */
export function isFileResponseMismatch(cause: unknown): boolean {
  return (
    isFileResponseMismatchError(cause) ||
    (cause instanceof Error &&
      (/did not serve the file|response has status: \d/i.test(cause.message) ||
        isFileResponseMismatch(cause.cause)))
  );
}

/** Saves the file a web link names, unless the server answers with an error or a web page. */
async function downloadWebLink(uri: string, file: ExpoFile, signal: AbortSignal): Promise<void> {
  // expo/fetch, not File.downloadFileAsync: that one does not return the Content-Type.
  const { fetch } = await import("../platform/fetch");
  const response = await fetch(uri, { signal });
  const mimeType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!response.ok) {
    await response.body?.cancel();
    throw new FileResponseMismatchError({ message: "The link did not serve the file." });
  }
  // Native targets read the whole file into memory because they lack streams.
  await file.write(new Uint8Array(await response.arrayBuffer()));
  if (signal.aborted) throw signal.reason;
  if (mimeType !== "text/html" && mimeType !== "application/xhtml+xml") return;
  // Servers also label real documents text/html, so the bytes have to look like markup too.
  const { FileMode } = await files();
  const handle = file.open(FileMode.ReadOnly);
  try {
    const start = String.fromCharCode(...(await handle.readBytes(1024)));
    if (/^(?:\u00ef\u00bb\u00bf)?\s*(?:<|$)/.test(start)) {
      throw new FileResponseMismatchError({ message: "The link did not serve the file." });
    }
  } finally {
    handle.close();
  }
}

export async function openAttachmentInViewer(input: {
  readonly uri: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly webLink?: boolean;
}): Promise<void> {
  const { File } = await files();
  const { NativeModuleRegistry } = await import("@bake-native/core");
  if (input.signal.aborted) return;
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (/^(file|content):/.test(input.uri)) {
      await new File(input.uri).copy(cached.file);
    } else if (input.webLink) {
      await downloadWebLink(input.uri, cached.file, input.signal);
    } else {
      await File.downloadFileAsync(input.uri, cached.file, { signal: input.signal });
    }
    if (input.signal.aborted) return;
    const endHandoff = beginForegroundHandoff();
    try {
      const viewer = NativeModuleRegistry.get<DocumentViewer>("DocumentViewer");
      if (!viewer) throw new Error("No document viewer is available.");
      await viewer.openFile(
        cached.file.uri,
        input.attachment.mimeType.split(";", 1)[0]?.trim() || "application/octet-stream",
      );
      cached.retainAfterHandoff();
    } finally {
      endHandoff();
    }
  } finally {
    cached.preview.dispose();
  }
}

/** The caller owns this cached file until disposal, unless it has been shared with another app. */
export async function downloadAttachmentForPreview(input: {
  readonly url: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly allowInlineMedia?: boolean;
}): Promise<AttachmentPreviewFile | null> {
  if (input.signal.aborted) return null;
  const { File } = await files();
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (input.signal.aborted) {
      cached.preview.dispose();
      return null;
    }
    const inline =
      input.allowInlineMedia && /^data:((?:image|video)\/[^,]+),([^#]*)/i.exec(input.url);
    if (inline) {
      const [, header = "", payload = ""] = inline;
      const declared = header.split(";", 1)[0]?.trim().toLowerCase();
      const expected = input.attachment.mimeType.split(";", 1)[0]?.trim().toLowerCase();
      if (declared !== expected && expected !== declared?.split("/")[0] + "/*") {
        throw new Error("The embedded media type does not match the attachment.");
      }
      cached.file.create();
      if (/;\s*base64\s*$/i.test(header)) {
        await cached.file.write(decodeURIComponent(payload), { encoding: "base64" });
      } else {
        await cached.file.write(decodeMediaBytes(payload));
      }
    } else {
      await File.downloadFileAsync(input.url, cached.file, { signal: input.signal });
    }
    if (input.signal.aborted) {
      cached.preview.dispose();
      return null;
    }
    return cached.preview;
  } catch (cause) {
    // Android may leave a partial file after a failed or interrupted request.
    cached.preview.dispose();
    if (input.signal.aborted) return null;
    throw new Error(
      (await getMessages())(
        msg("Could not download the attachment. Check the connection and try again."),
      ),
      {
        cause,
      },
    );
  }
}

export async function downloadAndShareAttachment(input: {
  readonly url: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly sourceIdentifier?: string;
}): Promise<void> {
  if ((await availableSharing(input.signal)) === null) return;
  const file = await downloadAttachmentForPreview(input);
  if (file === null) return;
  try {
    await file.share(input.signal, input.sourceIdentifier);
  } finally {
    file.dispose();
  }
}

export async function shareLocalAttachment(input: {
  readonly uri: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly sourceIdentifier?: string;
}): Promise<void> {
  if ((await availableSharing(input.signal)) === null) return;
  const { File } = await files();
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (input.signal.aborted) return;
    try {
      await new File(input.uri).copy(cached.file);
    } catch (cause) {
      if (input.signal.aborted) return;
      throw new Error((await getMessages())(msg("Could not prepare the attachment for sharing.")), {
        cause,
      });
    }
    if (!input.signal.aborted) {
      await cached.preview.share(input.signal, input.sourceIdentifier);
    }
  } finally {
    cached.preview.dispose();
  }
}

export async function writeGeneratedAttachmentFile(input: {
  readonly bytes: Uint8Array;
  readonly attachment: AttachmentFileMetadata;
}): Promise<AttachmentPreviewFile> {
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    await cached.file.write(input.bytes);
    return cached.preview;
  } catch (error) {
    cached.preview.dispose();
    throw error;
  }
}

export async function shareGeneratedAttachment(input: {
  readonly bytes: Uint8Array;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
}): Promise<boolean> {
  const sharing = await availableSharing(input.signal).catch(() => null);
  if (sharing === null) return false;
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (input.signal.aborted) return false;
    await cached.file.write(input.bytes);
    if (input.signal.aborted) return false;
    await cached.preview.share(input.signal);
    return true;
  } finally {
    cached.preview.dispose();
  }
}
