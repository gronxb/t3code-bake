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
