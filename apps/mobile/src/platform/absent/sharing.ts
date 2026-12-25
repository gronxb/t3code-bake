// Sharing a file out of the app, and text or files that another app shares into it. Text and
// links go out through the host's share sheet (platform/share.ts).
import { absent } from "./errors";

export interface SharingOptions {
  readonly mimeType?: string;
  readonly UTI?: string;
  readonly dialogTitle?: string;
  readonly anchor?: { x?: number; y?: number; width?: number; height?: number };
}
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
export const isAvailableAsync = async (): Promise<boolean> => false;
export const shareAsync: (uri: string, options?: SharingOptions) => Promise<void> =
  absent("Sharing a file");
export const getSharedPayloads = (): Array<SharePayload> => [];
export const getResolvedSharedPayloadsAsync = async (): Promise<Array<ResolvedSharePayload>> => [];
export const clearSharedPayloads = (): void => {};
