import { NotInThisVersionError } from "./absent/errors";

export interface SharingOptions {
  readonly mimeType?: string;
  readonly UTI?: string;
  readonly dialogTitle?: string;
  readonly anchor?: { x?: number; y?: number; width?: number; height?: number };
}

type Present = (item: { url: string; title?: string }) => Promise<unknown>;

/** Only the iOS presenter hands a local attachment to the receiver as a file. */
export function fileSharing(host: string, present: Present) {
  return {
    isAvailableAsync: async () => host === "ios",
    async shareAsync(uri: string, options?: SharingOptions): Promise<void> {
      if (host !== "ios") throw new NotInThisVersionError("Sharing a file");
      if (!uri.startsWith("file:///") || uri.endsWith("/") || /[?#]/.test(uri)) {
        throw new Error("Sharing an attachment needs a local file.");
      }
      const title = options?.dialogTitle;
      await present(title ? { url: uri, title } : { url: uri });
    },
  };
}
