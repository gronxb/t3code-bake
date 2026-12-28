import "../../native/crypto/Crypto.web";
import "../../native/file-system/FileSystem.web";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { files } from "./files";
import { stagePickerFiles } from "./picker-files";
import { isDocumentPickerCacheFile } from "../lib/composerAttachmentFiles";

const urls: string[] = [];
function pick(name: string) {
  const uri = URL.createObjectURL(new Blob([name]));
  urls.push(uri);
  return { name, uri };
}

beforeEach(() => {
  vi.stubEnv("BAKE_TARGET", "web");
});
afterEach(() => {
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  vi.unstubAllEnvs();
});

it.each(["document", "photo"])(
  "releases the %s picker URL after staging the bytes",
  async (kind) => {
    const asset = pick(kind === "photo" ? "photo.png" : "LICENSE");
    const result = await stagePickerFiles(kind === "photo" ? "ImagePicker" : "DocumentPicker", [
      asset,
    ]);
    const { File } = await files();
    const staged = new File(result[0]!.uri);
    expect(await staged.text()).toBe(asset.name);
    await expect(fetch(asset.uri)).rejects.toThrow();
    expect(staged.uri).not.toMatch(/\.$/);
  },
);

it("releases the whole selection when one document cannot be copied", async () => {
  const first = pick("first.txt");
  const broken = pick("broken.txt");
  const last = pick("last.txt");
  URL.revokeObjectURL(broken.uri);
  await expect(stagePickerFiles("DocumentPicker", [first, broken, last])).rejects.toThrow();
  await expect(fetch(first.uri)).rejects.toThrow();
  await expect(fetch(last.uri)).rejects.toThrow();
});

it.each(["LICENSE", "file.", "clip.mov:part", "x." + "a".repeat(255)])(
  "uses a portable temporary path for %s without renaming the chosen document",
  async (name) => {
    const { Paths } = await files();
    const [copy] = await stagePickerFiles("DocumentPicker", [pick(name)]);
    expect(copy!.asset.name).toBe(name);
    const asset = copy!;
    expect(isDocumentPickerCacheFile(asset.uri, Paths.cache.uri)).toBe(true);
    const leaf = decodeURIComponent(asset.uri.split("/").at(-1)!);
    expect(leaf).not.toMatch(/[<>:"|?*]|[. ]$/);
    expect(new TextEncoder().encode(leaf).length).toBeLessThanOrEqual(255);
  },
);
