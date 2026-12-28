import { NativeModuleRegistry } from "@bake-native/core";
import type { DocumentViewer } from "../../../native/document-viewer/DocumentViewer.native";
// Sharing a file out of the app, and text or files that another app shares into it. Text and
// links go out through the host's share sheet (platform/share.ts).
import { fileSharing } from "../file-sharing";
import { target } from "../host-platform";

export type { SharingOptions } from "../file-sharing";
export interface SharePayload {
  readonly shareType: string;
  readonly value: string;
  readonly mimeType?: string;
  readonly originalName?: string | null;
}
export type ResolvedSharePayload = SharePayload & {
  readonly contentUri: string | null;
  readonly contentType: string | null;
  readonly contentMimeType: string | null;
  readonly contentSize: number | null;
  readonly originalName: string | null;
};
export const { isAvailableAsync, shareAsync } = fileSharing(
  target,
  async (item) => {
    const { Share } = await import("../share");
    return Share.share(item);
  },
  target === "android" ? NativeModuleRegistry.get<DocumentViewer>("DocumentViewer") : null,
);
export const getSharedPayloads = (): Array<SharePayload> => [];
export const getResolvedSharedPayloadsAsync = async (): Promise<Array<ResolvedSharePayload>> => [];
export const clearSharedPayloads = (): void => {};
