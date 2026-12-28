import type { DocumentViewer } from "../../native/document-viewer/DocumentViewer.native";
import { NotInThisVersionError } from "./absent/errors";

export interface SharingOptions {
  readonly mimeType?: string;
  readonly UTI?: string;
  readonly dialogTitle?: string;
  readonly anchor?: { x?: number; y?: number; width?: number; height?: number };
}

type Present = (item: { url: string; title?: string }) => Promise<unknown>;

/** Android needs a read grant for the receiving app. Never pass a file to a text-only presenter. */
export function fileSharing(
  host: string,
  present: Present,
  android?: Pick<DocumentViewer, "shareFile"> | null,
) {
  const viewer = host === "android" ? android : null;
  return {
    isAvailableAsync: async () => host === "ios" || viewer != null,
    async shareAsync(uri: string, options?: SharingOptions): Promise<void> {
      if (host !== "ios" && !viewer) throw new NotInThisVersionError("Sharing a file");
      if (!uri.startsWith("file:///") || uri.endsWith("/") || /[?#]/.test(uri)) {
        throw new Error("Sharing an attachment needs a local file.");
      }
      const title = options?.dialogTitle;
      if (viewer) {
        const mime = options?.mimeType?.split(";", 1)[0]?.trim() || "application/octet-stream";
        return viewer.shareFile(uri, mime, title ?? "");
      }
      await present(title ? { url: uri, title } : { url: uri });
    },
  };
}
