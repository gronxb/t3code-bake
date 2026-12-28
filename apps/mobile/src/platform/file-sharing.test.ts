import { expect, it, vi } from "vite-plus/test";

import { fileSharing } from "./file-sharing";
import { fileUri } from "./file-index";

it("hands the iOS sheet one file URL and waits until the sheet closes", async () => {
  const uri = fileUri("file:///tmp/attachments", "서울 #1?.pdf");
  let close!: () => void;
  const present = vi.fn(
    () =>
      new Promise<void>((done) => {
        close = done;
      }),
  );
  const sharing = fileSharing("ios", present);
  expect(await sharing.isAvailableAsync()).toBe(true);
  const finished = vi.fn();
  const operation = sharing.shareAsync(uri, { dialogTitle: "Pages" }).then(finished);
  await Promise.resolve();
  expect(present).toHaveBeenCalledExactlyOnceWith({
    url: "file:///tmp/attachments/%EC%84%9C%EC%9A%B8%20%231%3F.pdf",
    title: "Pages",
  });
  expect(finished).not.toHaveBeenCalled();
  close();
  await operation;
  expect(finished).toHaveBeenCalledOnce();
});

it.each(["android", "web", "windows", "mac"])(
  "never sends a local path as text on %s",
  async (host) => {
    const present = vi.fn(async () => {});
    const sharing = fileSharing(host, present);
    expect(await sharing.isAvailableAsync()).toBe(false);
    await expect(sharing.shareAsync("file:///tmp/file.pdf")).rejects.toThrow();
    expect(present).not.toHaveBeenCalled();
  },
);

it.each([
  "https://example.test/a",
  "file://server/file",
  "file:///a#fragment",
  "file:///tmp/",
  "file:///a?query",
  "file:///",
])("refuses a nonlocal or incomplete file address %s", async (uri) => {
  const present = vi.fn(async () => {});
  await expect(fileSharing("ios", present).shareAsync(uri)).rejects.toThrow();
  expect(present).not.toHaveBeenCalled();
});

it("propagates a failed handoff", async () => {
  const error = new Error("no presenter");
  const sharing = fileSharing("ios", async () => {
    throw error;
  });
  await expect(sharing.shareAsync("file:///tmp/file.pdf")).rejects.toBe(error);
});
