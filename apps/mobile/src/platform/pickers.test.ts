import { beforeEach, expect, it, vi } from "vite-plus/test";

import { APP_ID } from "./app-id";

// The host: files by their address, and what the person chooses next.
const host = vi.hoisted(() => ({
  files: new Map<string, string>(),
  folders: new Set<string>(),
  chosen: { canceled: false, assets: [] as Array<Record<string, unknown>> },
  asked: [] as Array<unknown>,
}));
const CACHE = `file:///cache/${APP_ID}`;

// Not used by the pickers, but loading it asks the host for the module.
vi.mock("../../native/crypto/Crypto.native", () => ({ Crypto: {} }));
vi.mock("../../native/activity-result/ActivityResult.native", () => {
  const pick = async (options: unknown) => {
    host.asked.push(options);
    return host.chosen;
  };
  return { ActivityResult: { pickMedia: pick, pickDocument: pick } };
});
vi.mock("../../native/file-system/FileSystem.native", () => {
  const move = async (from: string, to: string) => {
    if (!from.startsWith("file:")) throw new Error(`no place on the disk: ${from}`);
    if (!host.files.has(from)) throw new Error(`not there: ${from}`);
    host.files.set(to, host.files.get(from)!);
  };
  return {
    FileSystem: {
      documentDirectory: "file:///documents/",
      cacheDirectory: "file:///cache/",
      readAsString: async (uri: string) => host.files.get(uri),
      readDirectory: async () => [],
      makeDirectory: async (uri: string) => void host.folders.add(uri),
      getInfo: async (uri: string) => ({
        exists: host.files.has(uri),
        isDirectory: false,
        size: host.files.get(uri)?.length,
      }),
      copy: move,
      move: async (from: string, to: string) => {
        await move(from, to);
        host.files.delete(from);
      },
      toTempFile: async (uri: string) => {
        host.files.set("file:///tmp/handoff", host.files.get(uri)!);
        return { uri: "file:///tmp/handoff" };
      },
      delete: async (uri: string) => {
        for (const file of [...host.files.keys()])
          if (file === uri || file.startsWith(`${uri}/`)) host.files.delete(file);
      },
    },
  };
});

import { isDocumentPickerCacheFile } from "../lib/composerAttachmentFiles";
import { files } from "./files";
import { getDocumentAsync, launchImageLibraryAsync } from "./pickers";

beforeEach(() => {
  host.files.clear();
  host.asked.length = 0;
  host.chosen = { canceled: false, assets: [] };
});
const inCache = () => [...host.files.keys()].filter((uri) => uri.startsWith(CACHE));

it.each([
  ["camera.JFIF", undefined, "image/jpeg", "image"],
  ["photo.PNG", "", "image/png", "image"],
  ["clip.MOV", undefined, "video/quicktime", "video"],
  ["wrong.jpg", "application/pdf", "application/pdf", "application"],
  ["unknown.xyz", undefined, undefined, undefined],
  ["file", undefined, undefined, undefined],
] as const)(
  "resolves media metadata for %s without overriding the host",
  async (name, mimeType, expectedMime, expectedType) => {
    const uri = "content://provider/picked/42";
    host.files.set(uri, "bytes");
    host.chosen.assets = [{ uri, name, mimeType }];
    const selection = await launchImageLibraryAsync({ mediaTypes: ["images", "videos"] });
    const asset = selection.assets![0]!;
    expect(asset.mimeType).toBe(expectedMime);
    expect(asset.type).toBe(expectedType);
    expect(asset.fileName).toBe(name);
  },
);

it("gives photos of another app as files of its own, with the size on the disk", async () => {
  host.files.set("content://media/picker/0/1?a=b", "12345");
  host.chosen.assets = [
    { uri: "content://media/picker/0/1?a=b", name: "1000 (1).png", mimeType: "image/png", size: 1 },
  ];
  const result = await launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    selectionLimit: 3,
  });
  expect(host.asked).toEqual([{ kind: "images", multiple: true, selectionLimit: 3 }]);
  const [asset] = result.assets!;
  expect(asset).toMatchObject({
    type: "image",
    mimeType: "image/png",
    fileName: "1000 (1).png",
    fileSize: 5,
  });
  expect(asset!.uri).toMatch(/\/ImagePicker\/[\da-f-]{36}\.png$/);
  expect(inCache()).toEqual([asset!.uri]);
  expect(host.files.has("file:///tmp/handoff")).toBe(false);

  // The next choice removes the copies of this one, also when nothing is chosen.
  host.chosen = { canceled: true, assets: [] };
  expect(await launchImageLibraryAsync({ mediaTypes: ["images", "videos"] })).toEqual({
    canceled: true,
    assets: null,
  });
  expect(host.asked[1]).toMatchObject({ kind: "all" });
  expect(inCache()).toEqual([]);
});

it("copies a chosen file, leaves the person's own, and names the copy so that the app removes it", async () => {
  const own = "file:///C:/Users/me/Report%20%233.tar.gz";
  host.files.set(own, "abc");
  host.files.set("file:///C:/Users/me/LICENSE", "x");
  host.chosen.assets = [
    { uri: own, name: "Report #3.tar.gz" },
    { uri: "file:///C:/Users/me/LICENSE", name: "LICENSE" },
  ];
  const { assets } = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  expect(assets!.map(({ name, size }) => [name, size])).toEqual([
    ["Report #3.tar.gz", 3],
    ["LICENSE", 1],
  ]);
  for (const { uri } of assets!) expect(isDocumentPickerCacheFile(uri, CACHE)).toBe(true);
  expect(host.files.has(own)).toBe(true);
});

it("says no more than that nothing was chosen", async () => {
  host.chosen.canceled = true;
  expect(await getDocumentAsync({ copyToCacheDirectory: true })).toEqual({
    canceled: true,
    assets: null,
  });
  expect(host.files.size).toBe(0);
});

it("rolls back only the failed selection and stages the next pick", async () => {
  const { Directory, File, Paths } = await files();
  const folder = new Directory(Paths.cache, "DocumentPicker");
  const first = { uri: "file:///C:/Users/me/first.txt", name: "first.txt" };
  const last = { uri: "file:///C:/Users/me/last.txt", name: "last.txt" };
  host.files.set(first.uri, "first");
  host.files.set(last.uri, "last");
  const draft = new File(Paths.document, "draft.txt");
  await new File(first.uri).copy(draft);
  const pick = () => getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  host.chosen.assets = [first];
  const previous = await pick();
  const before = new Map(host.files);
  const indexed = () =>
    folder
      .list()
      .map((file) => file.uri)
      .sort();
  const previousIndex = indexed();

  host.chosen.assets = [first, { uri: "file:///missing.txt", name: "missing.txt" }, last];
  await expect(pick()).rejects.toThrow("not there: file:///missing.txt");

  host.chosen.assets = [last];
  const retry = await pick();
  const retryUri = retry.assets![0]!.uri;
  expect(await new File(retryUri).text()).toBe("last");
  expect(retryUri).not.toBe(previous.assets![0]!.uri);
  expect(host.files).toEqual(new Map(before).set(retryUri, "last"));
  expect(indexed()).toEqual([...previousIndex, retryUri].sort());
});

it("removes a failed photo batch and keeps the saved draft readable offline", async () => {
  const { Directory, File, Paths } = await files();
  const photo = { uri: "file:///C:/Users/me/photo.jpg", name: "photo.jpg" };
  host.files.set(photo.uri, "photo");
  const draft = new File(Paths.document, "saved.jpg");
  await new File(photo.uri).copy(draft);
  const pick = () =>
    launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true });
  host.chosen.assets = [photo, { uri: "file:///missing.jpg" }, photo];
  await expect(pick()).rejects.toThrow("not there: file:///missing.jpg");
  expect(new Directory(Paths.cache, "ImagePicker").list()).toEqual([]);
  expect(await draft.text()).toBe("photo");
  expect(inCache()).toEqual([]);
  host.chosen.assets = [photo];
  const retry = await pick();
  expect(await new File(retry.assets![0]!.uri).text()).toBe("photo");
  expect(host.files.get(photo.uri)).toBe("photo");
});
