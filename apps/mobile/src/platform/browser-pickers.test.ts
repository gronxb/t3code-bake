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

it("keeps browser files while a selection is being imported and retires them on the next pick", async () => {
  await import("../../native/activity-result/ActivityResult.web");
  const { launchImageLibraryAsync } = await import("./pickers");
  const { File: LocalFile } = await files();
  let choice: File[] = [];
  vi.stubGlobal("document", {
    createElement: () =>
      Object.assign(new EventTarget(), {
        files: choice,
        style: {},
        remove() {},
        click(this: EventTarget) {
          this.dispatchEvent(new Event(choice.length ? "change" : "cancel"));
        },
      }),
  });
  const pickPhoto = async (name: string, lifetime: AbortSignal) => {
    choice = [new File([name], name, { type: "image/png" })];
    const result = await launchImageLibraryAsync({
      mediaTypes: ["images"],
      selectionLifetime: lifetime,
    });
    return new LocalFile(result.assets![0]!.uri);
  };
  const cancel = async () => {
    choice = [];
    await launchImageLibraryAsync({ mediaTypes: ["images"] });
  };
  const a = new AbortController();
  const b = new AbortController();
  try {
    const first = await pickPhoto("one.png", a.signal);
    const original = choice[0]!;
    const second = await pickPhoto("two.png", b.signal);
    expect(await first.text()).toBe("one.png");
    expect(await second.text()).toBe("two.png");
    b.abort();
    await cancel();
    expect(await first.text()).toBe("one.png");
    a.abort();
    await cancel();
    expect(first.exists).toBe(false);
    expect(second.exists).toBe(false);
    expect(await original.text()).toBe("one.png");
  } finally {
    a.abort();
    b.abort();
    vi.unstubAllGlobals();
  }
});

it("opens the browser picker for one file when the draft has one free attachment slot", async () => {
  await import("../../native/activity-result/ActivityResult.web");
  const { launchImageLibraryAsync } = await import("./pickers");
  const modes: boolean[] = [];
  vi.stubGlobal("document", {
    createElement: () =>
      Object.assign(new EventTarget(), {
        files: [],
        style: {},
        remove() {},
        click(this: EventTarget & { multiple: boolean }) {
          modes.push(this.multiple);
          this.dispatchEvent(new Event("cancel"));
        },
      }),
  });
  try {
    for (const selectionLimit of [1, 2]) {
      await launchImageLibraryAsync({
        mediaTypes: ["images", "videos"],
        allowsMultipleSelection: true,
        selectionLimit,
      });
    }
    expect(modes).toEqual([false, true]);
  } finally {
    vi.unstubAllGlobals();
  }
});

async function pickBrowserMedia(name: string, type: string, mediaTypes: ("images" | "videos")[]) {
  await import("../../native/activity-result/ActivityResult.web");
  const { launchImageLibraryAsync } = await import("./pickers");
  const photo = new File(["original"], name, { type });
  vi.stubGlobal("document", {
    createElement: () =>
      Object.assign(new EventTarget(), {
        files: [photo],
        style: {},
        remove() {},
        click(this: EventTarget) {
          this.dispatchEvent(new Event("change"));
        },
      }),
  });
  try {
    const result = await launchImageLibraryAsync({ mediaTypes });
    return result.assets![0]!;
  } finally {
    vi.unstubAllGlobals();
  }
}

it.each([
  ["photo.png", "image/png; profile=srgb", "image/png"],
  ["photo.jpg", "image/jpg", "image/jpeg"],
  ["photo.gif", "application/octet-stream", "image/gif"],
] as const)(
  "keeps %s with host type %s eligible for original upload",
  async (name, type, expected) => {
    const { isProviderSendTurnSupportedImageMimeType } =
      await import("@t3tools/contracts/chatAttachment");
    const asset = await pickBrowserMedia(name, type, ["images"]);
    expect(asset.mimeType).toBe(expected);
    expect(isProviderSendTurnSupportedImageMimeType(asset.mimeType!)).toBe(true);
    const { File: LocalFile } = await files();
    expect(await new LocalFile(asset.uri).text()).toBe("original");
  },
);

it.each([
  ["Recording.MOV", "application/octet-stream", "video/quicktime"],
  ["movie.mp4", "video/mp4; codecs=avc1", "video/mp4"],
  ["clip.m2ts", "video/vnd.dlna.mpeg-tts", "video/mp2t"],
  ["photo.heic", "application/unknown", "image/heic"],
  ["wrong.mp4", "application/pdf", "application/pdf"],
] as const)("uses shared media metadata for %s", async (name, type, expected) => {
  const asset = await pickBrowserMedia(name, type, ["images", "videos"]);
  expect(asset.mimeType).toBe(expected);
  expect(asset.type).toBe(expected.split("/")[0]);
});

it.each([
  ["clamp.ts", "video/mp2t"],
  ["clamp.mts", "video/vnd.dlna.mpeg-tts"],
  ["radio.asx", "video/x-ms-asf"],
])("keeps %s out of the video upload path", async (name, type) => {
  const asset = await pickBrowserMedia(name, type, ["images", "videos"]);
  expect(asset.type).not.toBe("video");
  expect(asset.mimeType?.startsWith("video/")).toBeFalsy();
});
