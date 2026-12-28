import "../../native/file-system/FileSystem.web";
import { expect, it } from "vite-plus/test";
import { files } from "./files";

it("removes a missing copy from the file list when its source cannot be read", async () => {
  const { File, Paths } = await files();
  const source = new File(Paths.cache, "missing-photo.png");
  const target = new File(Paths.document, "draft-photo.png");
  const copying = source.copy(target);
  expect(target.exists).toBe(true);
  await expect(copying).rejects.toThrow("missing-photo.png");
  expect(target.exists).toBe(false);
  expect(Paths.document.list().map((file) => file.uri)).not.toContain(target.uri);
});

it("keeps the size and contents of a backup after a failed replacement", async () => {
  const { File, Paths } = await files();
  const target = new File(Paths.document, "share.json.bak");
  await target.write("saved");
  const missing = new File(Paths.cache, "missing-share.json");
  await expect(missing.copySync(target, { overwrite: true })).rejects.toThrow("missing-share.json");
  await expect(target.text()).rejects.toThrow("missing-share.json");
  expect(await target.text()).toBe("saved");
  expect(target.size).toBe(5);
});

it("does not put a removed draft back in the list when its copy finishes", async () => {
  const { File, Paths } = await files();
  const source = new File(Paths.cache, "picked.txt");
  await source.write("original");
  const target = new File(Paths.document, "discarded.txt");
  const copying = source.copy(target);
  target.delete();
  await copying;
  expect(await source.text()).toBe("original");
  await expect(target.text()).rejects.toThrow("discarded.txt");
  expect(target.exists).toBe(false);
});

it("keeps a recreated picker folder empty after its previous copy completes", async () => {
  const { Directory, File, Paths } = await files();
  const folder = new Directory(Paths.cache, "next-pick");
  folder.create();
  const source = new File(Paths.document, "original.png");
  await source.write("photo");
  const copying = source.copy(folder);
  folder.delete();
  folder.create();
  await copying;
  expect(await source.text()).toBe("photo");
  expect(folder.list()).toEqual([]);
});

it("keeps a later copy when the earlier source is missing", async () => {
  const { File, Paths } = await files();
  const source = new File(Paths.cache, "replacement.txt");
  await source.write("replacement");
  const target = new File(Paths.document, "new-draft.txt");
  const failed = new File(Paths.cache, "lost.txt").copy(target);
  const replacement = source.copy(target);
  await expect(failed).rejects.toThrow("lost.txt");
  expect(target.size).toBe(source.size);
  await replacement;
  expect(await target.text()).toBe("replacement");
});
