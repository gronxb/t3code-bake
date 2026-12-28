import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { APP_ID } from "./app-id";
import { isInside } from "./file-index";

// The host over real folders, all below one temporary folder that this test makes and removes.
const host = vi.hoisted(() => ({
  documentDirectory: "",
  cacheDirectory: "",
  touched: [] as Array<string>,
  beforeList: Promise.resolve(),
}));

vi.mock("../../native/file-system/FileSystem.native", () => {
  const path = (uri: string) => {
    host.touched.push(uri);
    return fileURLToPath(uri);
  };
  return {
    FileSystem: {
      get documentDirectory() {
        return host.documentDirectory;
      },
      get cacheDirectory() {
        return host.cacheDirectory;
      },
      async readDirectory(uri: string) {
        await host.beforeList;
        return NodeFs.readdirSync(path(uri));
      },
      async getInfo(uri: string) {
        const at = path(uri);
        if (!NodeFs.existsSync(at)) return { exists: false, isDirectory: false };
        const stat = NodeFs.statSync(at);
        return { exists: true, isDirectory: stat.isDirectory(), size: stat.size };
      },
      async makeDirectory(uri: string) {
        NodeFs.mkdirSync(path(uri), { recursive: true });
      },
      async writeAsString(uri: string, text: string) {
        NodeFs.writeFileSync(path(uri), text);
      },
      async readAsString(uri: string) {
        return NodeFs.readFileSync(path(uri), "utf8");
      },
      async delete(uri: string) {
        NodeFs.rmSync(path(uri), { recursive: true, force: true });
      },
      async copy(from: string, to: string) {
        NodeFs.copyFileSync(path(from), path(to));
      },
      async move(from: string, to: string) {
        NodeFs.renameSync(path(from), path(to));
      },
      async downloadFile() {
        return { status: 503 };
      },
    },
  };
});

let root = "";
const uri = (...parts: Array<string>) => pathToFileURL(NodePath.join(root, ...parts)).href;
const write = (text: string, ...parts: Array<string>) => {
  const at = NodePath.join(root, ...parts);
  NodeFs.mkdirSync(NodePath.dirname(at), { recursive: true });
  NodeFs.writeFileSync(at, text);
};
const read = (...parts: Array<string>) =>
  NodeFs.readFileSync(NodePath.join(root, ...parts), "utf8");
const strays = () =>
  host.touched.filter(
    (at) =>
      ![uri("Documents", APP_ID), uri("Caches", APP_ID)].some(
        (own) => at === own || isInside(own, at),
      ),
  );

beforeEach(() => {
  vi.resetModules();
  root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "own-folder-"));
  write("private", "Documents", "taxes", "2026.txt");
  write("other", "Documents", `${APP_ID}-other`, "a.txt");
  write("cache", "Caches", "browser", "b.bin");
  Object.assign(host, {
    documentDirectory: `${uri("Documents")}/`,
    cacheDirectory: `${uri("Caches")}/`,
    beforeList: Promise.resolve(),
  });
  host.touched.length = 0;
});
afterEach(() => NodeFs.rmSync(root, { recursive: true, force: true }));

it("knows its files again and never looks at what lies beside its folder", async () => {
  write("saved", "Documents", APP_ID, "drafts", "one.json");
  const { Directory, File, Paths } = await (await import("./files")).files();

  expect(new File(Paths.document, "drafts", "one.json").exists).toBe(true);
  expect(new Directory(Paths.document).list().map(({ name }) => name)).toEqual(["drafts"]);
  expect(new File(uri("Documents", "taxes", "2026.txt")).exists).toBe(false);
  expect(new Directory(uri("Documents")).list().map(({ name }) => name)).toEqual([APP_ID]);

  const file = new File(Paths.document, "outbox", "two.json");
  file.create({ intermediates: true });
  await file.write("text");
  await file.copy(new File(Paths.cache, "copy.json"));
  await file.move(new File(Paths.document, "outbox", "three.json"));
  new Directory(Paths.document, "drafts").delete();
  expect(await new File(Paths.cache, "copy.json").text()).toBe("text");

  expect(NodeFs.readdirSync(NodePath.join(root, "Documents", APP_ID))).toEqual(["outbox"]);
  expect(strays()).toEqual([]);
});

it("changes nothing outside its folder, however the address is written", async () => {
  const { Directory, File, Paths } = await (await import("./files")).files();
  const own = new File(Paths.document, "own.txt");
  await own.write("own");
  const foreign = [
    uri("Documents", "taxes", "2026.txt"),
    uri("Documents", `${APP_ID}-other`, "a.txt"),
    `${Paths.document.uri}/%2e%2e/taxes/2026.txt`,
    `${Paths.document.uri}/x%2F..%2F..%2Ftaxes%2F2026.txt`,
    `${Paths.document.uri}/..%5Ctaxes%5C2026.txt`,
  ];
  for (const at of foreign) {
    const file = new File(at);
    expect(() => file.create({ overwrite: true })).toThrow();
    expect(() => file.delete()).toThrow();
    await expect(file.write("gone")).rejects.toThrow("not in the folder of the app");
    await expect(own.copy(file)).rejects.toThrow("not in the folder of the app");
    expect(() => own.move(file, { overwrite: true })).toThrow("not in the folder of the app");
    expect(() => file.move(new File(Paths.document, "taken.txt"))).toThrow(
      "not in the folder of the app",
    );
    await expect(File.downloadFileAsync("https://example.com/a", file)).rejects.toThrow(
      "not in the folder of the app",
    );
  }
  for (const folder of [uri("Documents"), Paths.document.uri])
    expect(() => new Directory(folder).delete()).toThrow();
  expect(read("Documents", "taxes", "2026.txt")).toBe("private");
  expect(read("Documents", `${APP_ID}-other`, "a.txt")).toBe("other");
  expect(read("Documents", APP_ID, "own.txt")).toBe("own");
  expect(strays()).toEqual([]);
});

it("ends where a link leads back up", async () => {
  write("saved", "Documents", APP_ID, "drafts", "one.json");
  NodeFs.symlinkSync(
    NodePath.join(root, "Documents", APP_ID),
    NodePath.join(root, "Documents", APP_ID, "drafts", "loop"),
    "junction",
  );
  await (await import("./files")).files();
  expect(host.touched.length).toBeLessThan(20);
});

it("asks the host for nothing until the first call needs a file, and only once", async () => {
  let release = () => {};
  host.beforeList = new Promise<void>((resolve) => (release = resolve));
  const { files } = await import("./files");
  expect(host.touched).toEqual([]);
  let ready = 0;
  const both = [files(), files()].map((wait) => wait.then(() => (ready += 1)));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(ready).toBe(0);
  release();
  await Promise.all(both);
  const asked = host.touched.length;
  await files();
  expect(host.touched.length).toBe(asked);
});

// Names that a person gives a file. `?` cannot stand in a name on Windows, where this test also runs.
const NAMES = [
  "icon@2x.png",
  "Report #3, v2+final.pdf",
  "50% off & more.txt",
  "a=b;c$.md",
  "한글 [1].png",
];

it.each(NAMES)("knows %s again after a new start, under one address", async (name) => {
  const first = await (await import("./files")).files();
  const file = new first.File(first.Paths.document, name);
  await file.write("text");
  expect(file.uri).not.toMatch(/[#?]/);
  expect(NodeFs.readdirSync(NodePath.join(root, "Documents", APP_ID))).toEqual([name]);

  vi.resetModules();
  const { Directory, File, Paths } = await (await import("./files")).files();
  // By its name, by the address that was saved, and by an address as an earlier version of the app saved it.
  for (const again of [
    new File(Paths.document, name),
    new File(file.uri),
    new File(`${Paths.document.uri}/${encodeURI(name)}`),
  ]) {
    expect(again.uri).toBe(file.uri);
    expect(again.size).toBe(4);
    expect(await again.text()).toBe("text");
  }
  expect(new Directory(Paths.document).list().map((entry) => entry.uri)).toEqual([file.uri]);
});

it("keeps a name that looks like a part of an address when a file is copied", async () => {
  write("text", "Documents", APP_ID, "a%20b.txt");
  const { Directory, File, Paths } = await (await import("./files")).files();
  const [found] = new Directory(Paths.document).list();
  await (found as InstanceType<typeof File>).copy(Paths.cache);
  expect(NodeFs.readdirSync(NodePath.join(root, "Caches", APP_ID))).toEqual(["a%20b.txt"]);
});

it("leaves the address of another app's content as it is", async () => {
  const { File } = await (await import("./files")).files();
  const address = "content://media/external/file/12?name=a%2Bb&x=1#p";
  expect(new File(address).uri).toBe(address);
});

it.each(["write", "move", "download"])(
  "keeps a draft readable after an awaited %s fails",
  async (operation) => {
    write("saved", "Documents", APP_ID, "draft.json");
    const { File, Paths } = await (await import("./files")).files();
    const draft = new File(Paths.document, "draft.json");
    const target = new File(Paths.cache, "missing", "attachment.pdf");
    if (operation === "download") {
      await expect(File.downloadFileAsync("https://example.com/a", target)).rejects.toThrow("503");
    } else if (operation === "move") {
      await expect(new File(Paths.cache, "absent.tmp").move(target)).rejects.toThrow("absent.tmp");
    } else {
      await expect(target.write("attachment")).rejects.toThrow("attachment.pdf");
    }
    expect(await draft.text()).toBe("saved");
  },
);

it("reports an unawaited backup failure once even when a picked file also fails", async () => {
  write("saved", "Documents", APP_ID, "draft.json");
  const { File, Paths } = await (await import("./files")).files();
  const draft = new File(Paths.document, "draft.json");
  new File(Paths.document, "missing-backup.json").copySync(new File(Paths.document, "backup.json"));
  await expect(new File(Paths.cache, "missing-photo.jpg").copy(Paths.document)).rejects.toThrow(
    "missing-photo.jpg",
  );
  await expect(draft.text()).rejects.toThrow("missing-backup.json");
  expect(await draft.text()).toBe("saved");
});

it("reports a background write failure even after a successful attachment copy", async () => {
  write("saved", "Documents", APP_ID, "draft.json");
  const { File, Paths } = await (await import("./files")).files();
  const draft = new File(Paths.document, "draft.json");
  NodeFs.mkdirSync(NodePath.join(root, "Documents", APP_ID, "blocked.json"));
  new File(Paths.document, "blocked.json").create();
  const copy = new File(Paths.cache, "copy.json");
  await draft.copy(copy);
  await expect(copy.text()).rejects.toThrow("blocked.json");
  expect(await copy.text()).toBe("saved");
});
