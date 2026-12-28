import "../../../native/file-system/FileSystem.web";
import { IncomingShareInbox } from "./incoming-share-inbox";
import { buildIncomingShareDraft } from "./incoming-share-model";
import {
  loadIncomingShareDrafts,
  writeIncomingShareDraft,
  removeIncomingShareDraft,
} from "./incoming-share-storage";
import { expect, it, vi } from "vite-plus/test";
import { incomingShareReceiver } from "./incoming-share-native";

function setup(platform: string, items: unknown[]) {
  let emit: ((id: string) => void) | undefined;
  const ack = vi.fn(async (_id: string) => false);
  const pending = vi.fn();
  const peek = vi.fn(async () => JSON.stringify({ id: "one", payloads: items }));
  const host = {
    peek,
    acknowledge: ack,
    onPending(listener: (id: string) => void) {
      emit = listener;
      return () => {
        emit = undefined;
      };
    },
  };
  const receiver = incomingShareReceiver(platform, () => host, pending);
  return { receiver, ack, pending, peek, notify: (id: string) => emit?.(id) };
}

it("reads cold and warm handoffs without acknowledging the event that arrived mid-save", async () => {
  const photo = {
    shareType: "image",
    value: "content://media/photo",
    mimeType: "image/png",
    originalName: "photo.png",
    contentSize: 125,
  };
  const text = { shareType: "text", value: "Review" };
  const { receiver, ack, pending, notify, peek } = setup("android", [text, photo]);
  const stop = receiver.subscribe();
  expect(await receiver.read()).toMatchObject([text, photo]);
  expect(receiver.resolved()[1]).toMatchObject({
    contentSize: 125,
    contentUri: photo.value,
    contentMimeType: photo.mimeType,
  });
  notify("two");
  expect(ack).not.toHaveBeenCalled();
  expect(pending).toHaveBeenCalledOnce();
  ack.mockResolvedValueOnce(true);
  await receiver.acknowledge();
  expect(ack).toHaveBeenCalledWith("one");
  expect(pending).toHaveBeenCalledTimes(2);
  expect(receiver.resolved()).toEqual([]);
  stop();
  notify("three");
  expect(pending).toHaveBeenCalledTimes(2);
  peek.mockResolvedValueOnce("");
  expect(await receiver.read()).toEqual([]);
  await receiver.acknowledge();
  expect(ack).toHaveBeenCalledOnce();
});

it("keeps a failed iOS acknowledgement available for retry", async () => {
  const file = { shareType: "file", value: "file:///group/item.pdf" };
  const { receiver, ack } = setup("ios", [file]);
  await receiver.read();
  ack.mockRejectedValueOnce(new Error("busy"));
  await expect(receiver.acknowledge()).rejects.toThrow("busy");
  expect(receiver.resolved()).toMatchObject([file]);
  await receiver.acknowledge();
  expect(ack.mock.calls).toEqual([["one"], ["one"]]);
});

it("does not read the App Group again on a Personal Team build", async () => {
  const { receiver, peek } = setup("ios", []);
  peek.mockRejectedValueOnce({ code: "ERR_FAILED_TO_RESOLVE_APP_GROUP_ID" });
  expect(await receiver.read()).toEqual([]);
  expect(await receiver.read()).toEqual([]);
  expect(peek).toHaveBeenCalledOnce();
});

it.each([
  ["android", "file:///external/item"],
  ["ios", "content://media/item"],
])("rejects foreign file locations on %s", async (platform, value) => {
  const { receiver, ack } = setup(platform, [{ shareType: "file", value }]);
  await expect(receiver.read()).rejects.toThrow("location");
  expect(ack).not.toHaveBeenCalled();
});

it("persists a mixed handoff before acknowledging and replays it without copying twice", async () => {
  const uri = "content://documents/35";
  const { receiver, ack } = setup("android", [
    { shareType: "text", value: "Open this" },
    { shareType: "url", value: "https://example.org/" },
    {
      shareType: "file",
      value: uri,
      originalName: "archive.zip",
      mimeType: "application/zip",
      contentSize: 3,
    },
  ]);
  const saved = "file:///documents/owned/archive.zip";
  const persistFile = vi.fn(async () => saved);
  const clearError = vi.fn();
  const inbox = new IncomingShareInbox({
    loadDrafts: () => loadIncomingShareDrafts({ strict: true }),
    writeDraft: writeIncomingShareDraft,
    removeDraft: removeIncomingShareDraft,
    getPayloads: receiver.read,
    clearPayloads: receiver.acknowledge,
    idForPayloads: async () => "share-roundtrip",
    now: () => "2026-08-28T12:00:00.000Z",
    onClearError: clearError,
    buildDraft: async (input) => ({
      draft: await buildIncomingShareDraft({
        ...input,
        resolvedPayloads: receiver.resolved(),
        fileReader: {
          readBase64: async () => {
            throw new Error("A document must not be read into JS");
          },
          readSize: async (path) => (path === saved ? 3 : null),
          persistFile,
          removeOwnedFile: () => undefined,
        },
      }),
      cleanup: async () => undefined,
    }),
  });
  const interruption = new Error("interrupted acknowledgement");
  ack.mockImplementationOnce(async () => {
    const stored = await loadIncomingShareDrafts({ strict: true });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.text).toBe("Open this\n\nhttps://example.org/");
    throw interruption;
  });
  const first = await inbox.refresh({ ingestNative: true });
  expect(clearError).toHaveBeenCalledWith(interruption);
  expect(first[0]?.attachments).toMatchObject([
    { name: "archive.zip", fileUri: saved, sizeBytes: 3 },
  ]);
  expect(await inbox.refresh({ ingestNative: true })).toEqual(first);
  expect(persistFile).toHaveBeenCalledExactlyOnceWith(uri, "archive.zip");
  expect(ack.mock.calls).toEqual([["one"], ["one"]]);
});
