import { expect, it, vi } from "vite-plus/test";
import { writePhotoBlob } from "../../native/file-system/FileSystem.web";
import { mediaFileName } from "../lib/attachmentFileName";
import { saveToMediaLibrary } from "../lib/saveToMediaLibrary";
import { files } from "./files";

it("keeps downloaded media readable after preview cleanup and releases the browser URL", async () => {
  vi.stubEnv("BAKE_TARGET", "web");
  const links: { href: string; download: string }[] = [];
  vi.stubGlobal("document", {
    createElement(tag: string) {
      expect(tag).toBe("a");
      return {
        href: "",
        download: "",
        click() {
          links.push({ href: this.href, download: this.download });
        },
      };
    },
  });
  try {
    const { Paths, File } = await files();
    const bytes = new Uint8Array([0, 255, 78, 1, 2, 3]);
    for (const [type, name, expected] of [
      ["IMAGE/PNG; charset=binary", "../a/b.png", "b.png"],
      ["video/mp4", "C:\\temp\\clip.exe", "clip.exe.mp4"],
    ] as const) {
      const file = new File(Paths.cache, expected);
      await file.writeFromHost((uri) =>
        writePhotoBlob(uri, new Blob([bytes], { type: "application/octet-stream" })),
      );
      vi.useFakeTimers();
      await saveToMediaLibrary(file.uri, type, name);
      file.delete();
      const link = links.at(-1)!;
      expect(link.download).toBe(expected);
      const response = await fetch(link.href);
      expect(response.headers.get("content-type")).toBe(type.split(";")[0]!.toLowerCase());
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
      await expect(fetch(link.href)).rejects.toThrow();
    }
    expect(links).toHaveLength(2);
    await expect(saveToMediaLibrary("missing", "image/png", "broken.png")).rejects.toThrow();
    await expect(saveToMediaLibrary("missing", "text/html", "file.html")).rejects.toThrow();
    expect(links).toHaveLength(2);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("preserves the media extension and limits the suggested name to 255 UTF-8 bytes", () => {
  expect(mediaFileName("../.hidden/..", "image/png")).toBe("attachment.png");
  expect(mediaFileName("photo.JPEG", "image/jpg")).toBe("photo.JPEG");
  const name = mediaFileName("a".repeat(500) + ".html", "video/quicktime");
  expect(name.endsWith(".mov")).toBe(true);
  expect(new TextEncoder().encode(name).length).toBe(255);
});

it("releases the URL immediately if a browser refuses the download", async () => {
  vi.stubEnv("BAKE_TARGET", "web");
  let address = "";
  vi.stubGlobal("document", {
    createElement: () => ({
      href: "",
      click() {
        address = this.href;
        throw new Error("download refused");
      },
    }),
  });
  try {
    const { Paths, File } = await files();
    const file = new File(Paths.cache, "refused.png");
    await file.writeFromHost((uri) => writePhotoBlob(uri, new Blob(["bytes"])));
    await expect(saveToMediaLibrary(file.uri, "image/png", "refused.png")).rejects.toThrow(
      "download refused",
    );
    expect(address).toMatch(/^blob:/);
    await expect(fetch(address)).rejects.toThrow();
    file.delete();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
