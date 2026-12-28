import "../../../native/file-system/FileSystem.web";
import { expect, it, vi } from "vite-plus/test";
import { files } from "../../platform/files";
import { loadIncomingShareDrafts, writeIncomingShareDraft } from "./incoming-share-storage";

it("stops replacement if the asynchronous backup fails and keeps the saved share readable", async () => {
  const draft = {
    schemaVersion: 1,
    id: "share-backup",
    createdAt: "2026-08-28T12:00:00.000Z",
    text: "Saved",
    attachments: [],
    warnings: [],
  } as const;
  await writeIncomingShareDraft(draft);
  const { File, Paths } = await files();
  // Fail inside the real file queue, after the previous draft has been read.
  const missing = new File(Paths.cache, "unreadable-share.json");
  const copyFile = File.prototype.copy;
  const copy = vi.spyOn(File.prototype, "copy").mockImplementationOnce(copyFile.bind(missing));
  const queuedCopy = File.prototype.copySync;
  const copySync = vi
    .spyOn(File.prototype, "copySync")
    .mockImplementationOnce(queuedCopy.bind(missing));
  const move = vi.spyOn(File.prototype, "moveSync");
  try {
    await expect(writeIncomingShareDraft({ ...draft, text: "Replacement" })).rejects.toMatchObject({
      operation: "write",
      shareId: draft.id,
      cause: expect.objectContaining({ message: expect.stringContaining("unreadable-share.json") }),
    });
    expect(copy).toHaveBeenCalledOnce();
    expect(move).not.toHaveBeenCalled();
    await expect(loadIncomingShareDrafts({ strict: true })).resolves.toEqual([draft]);
    await writeIncomingShareDraft({ ...draft, text: "Retry" });
    await expect(loadIncomingShareDrafts({ strict: true })).resolves.toEqual([
      { ...draft, text: "Retry" },
    ]);
  } finally {
    move.mockRestore();
    copySync.mockRestore();
    copy.mockRestore();
  }
});
