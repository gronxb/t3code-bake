import "../../native/crypto/Crypto.web";
import { expect, it, vi } from "vite-plus/test";
import { readPhotoBlob } from "../../native/file-system/FileSystem.web";
import { files } from "./files";
import { stageBrowserImage } from "./browser-image-paste";

it("stages only matching clipboard image bytes and never replaces an earlier paste", async () => {
  vi.stubEnv("BAKE_TARGET", "web");
  try {
    const { File } = await files();
    const image = new Blob(["GIF89a"], { type: "image/gif" });
    const uri = await stageBrowserImage(image, "test-a");
    expect(uri).toMatch(/\/t3-composer-paste\/test-a.gif$/);
    const file = new File(uri);
    expect(file.exists).toBe(true);
    expect(file.type).toBe("image/gif");
    await expect(stageBrowserImage(image, "test-a")).rejects.toThrow("exists");
    await expect(
      stageBrowserImage(new Blob([image], { type: "image/png" }), "test-b"),
    ).rejects.toThrow("format");
    await expect(stageBrowserImage(new Blob([]), "test-c")).rejects.toThrow("size");
    expect(await readPhotoBlob(uri).text()).toBe("GIF89a");
    expect(file.size).toBe(6);
    const { Paths } = await files();
    const moved = new File(Paths.cache, "test-moved.bin");
    await file.move(moved);
    expect(new File(uri).exists).toBe(false);
    expect(new File(uri).type).toBe("");
    expect(moved.type).toBe("image/gif");
    expect(moved.size).toBe(6);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps the known media type during a queued copy", async () => {
  const { File, Paths } = await files();
  const source = new File(Paths.cache, "copy-source.gif");
  await source.write("GIF89a");
  const target = new File(Paths.cache, "copy-destination.gif");
  const pending = source.copySync(target);
  expect(target.type).toBe("image/gif");
  await pending;
  expect(target.type).toBe("image/gif");
});

it("never reads clipboard bytes for a discarded draft", async () => {
  vi.stubEnv("BAKE_TARGET", "web");
  try {
    const { convertPastedImagesToAttachments } = await import("../lib/composerImages");
    const blob = new Blob(["GIF89a"], { type: "image/gif" });
    const read = vi.spyOn(blob, "slice");
    const result = await convertPastedImagesToAttachments({
      uris: [blob, blob],
      signal: AbortSignal.abort(),
    });
    expect(read).not.toHaveBeenCalled();
    expect(result.attachments).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("saves document clipboard bytes under an owned name and checks limits before reading", async () => {
  vi.stubEnv("BAKE_TARGET", "web");
  try {
    const { convertPastedFilesToAttachments } = await import("../lib/composerImages");
    const doc = new File(["abc"], "notes #1.txt", { type: "text/plain" });
    const read = vi.spyOn(doc, "arrayBuffer");
    for (const maxBytes of [undefined, 2]) {
      const result = await convertPastedFilesToAttachments({ uris: [doc], maxBytes });
      expect(result.attachments).toEqual([]);
      expect(result.error).toBeTruthy();
    }
    const cancelled = await convertPastedFilesToAttachments({
      uris: [doc],
      maxBytes: 3,
      signal: AbortSignal.abort(),
    });
    expect(cancelled.attachments).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    const result = await convertPastedFilesToAttachments({ uris: [doc], maxBytes: 3 });
    expect(result.error).toBeNull();
    expect(result.attachments).toHaveLength(1);
    const saved = result.attachments[0]!;
    expect(saved).toMatchObject({ type: "file", name: doc.name, mimeType: doc.type, sizeBytes: 3 });
    const { Paths } = await files();
    const { resolveOwnedComposerAttachmentFileUri } =
      await import("../lib/composerAttachmentFiles");
    expect(resolveOwnedComposerAttachmentFileUri(saved.fileUri, Paths.document.uri)).toBe(
      saved.fileUri,
    );
    expect(decodeURIComponent(saved.fileUri)).toMatch(
      /\/t3-composer-attachments\/[a-f0-9-]{36}-notes -1\.txt$/,
    );
    expect(await readPhotoBlob(saved.fileUri).text()).toBe("abc");
  } finally {
    vi.unstubAllEnvs();
  }
});
