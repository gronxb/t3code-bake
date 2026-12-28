import type { IncomingShare } from "../../../native/incoming-share/IncomingShare.native";
import type { ResolvedSharePayload, SharePayload } from "../../platform/absent/sharing";

const IOS_APP_GROUP_UNAVAILABLE_ERROR_CODE = "ERR_FAILED_TO_RESOLVE_APP_GROUP_ID";

function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }
  return typeof error.code === "string" ? error.code : null;
}

/** Personal Team builds do not have an App Group. */
export function createIncomingSharePayloadReader(input: {
  readonly platform: string;
  readonly readPayloads: () => Promise<ReadonlyArray<SharePayload>>;
}): () => Promise<ReadonlyArray<SharePayload>> {
  let isUnavailable = false;

  return async () => {
    if (isUnavailable) {
      return [];
    }

    try {
      return await input.readPayloads();
    } catch (error) {
      if (input.platform === "ios" && errorCode(error) === IOS_APP_GROUP_UNAVAILABLE_ERROR_CODE) {
        isUnavailable = true;
        return [];
      }
      throw error;
    }
  };
}

const kinds = new Set(["text", "url", "image", "audio", "video", "file"]);

function decodePayload(value: unknown, platform: string): ResolvedSharePayload {
  if (!value || typeof value !== "object") throw new Error("Invalid shared item");
  const item = value as Record<string, unknown>;
  const shareType = item.shareType;
  const uri = item.value;
  if (typeof shareType !== "string" || !kinds.has(shareType) || typeof uri !== "string") {
    throw new Error("Invalid shared item");
  }
  const file = shareType !== "url" && shareType !== "text";
  if (file && !uri.startsWith(platform === "android" ? "content://" : "file:///")) {
    throw new Error("Unexpected shared file location");
  }
  const mimeType =
    typeof item.mimeType === "string" && item.mimeType.trim() ? item.mimeType : undefined;
  return {
    shareType,
    value: uri,
    ...(mimeType ? { mimeType } : {}),
    originalName: typeof item.originalName === "string" ? item.originalName : null,
    contentType: file ? shareType : null,
    contentMimeType: mimeType ?? null,
    contentUri: file ? uri : null,
    contentSize:
      typeof item.contentSize === "number" &&
      Number.isSafeInteger(item.contentSize) &&
      item.contentSize >= 0
        ? item.contentSize
        : null,
  };
}

/** Only the serialized inbox reads or acknowledges the current batch. */
export function incomingShareReceiver(
  platform: string,
  host: () => IncomingShare | null,
  pending: () => void,
) {
  let current: { id: string; host: IncomingShare; items: ResolvedSharePayload[] } | undefined;
  return {
    read: createIncomingSharePayloadReader({
      platform,
      async readPayloads() {
        const source = host();
        if (!source) return [];
        const text = await source.peek();
        if (!text) {
          current = undefined;
          return [];
        }
        const batch = JSON.parse(text) as { id?: unknown; payloads?: unknown };
        if (
          typeof batch.id !== "string" ||
          !batch.id ||
          !Array.isArray(batch.payloads) ||
          !batch.payloads.length
        ) {
          throw new Error("Invalid incoming share");
        }
        const items = batch.payloads.map((value: unknown) => decodePayload(value, platform));
        current = { id: batch.id, host: source, items };
        return items;
      },
    }),
    resolved: () => current?.items ?? [],
    async acknowledge() {
      if (!current) return;
      const more = await current.host.acknowledge(current.id);
      current = undefined;
      if (more) pending();
    },
    subscribe: () => host()?.onPending(pending) ?? (() => {}),
  };
}
