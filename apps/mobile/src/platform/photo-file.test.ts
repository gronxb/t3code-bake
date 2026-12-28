import { expect, it } from "vite-plus/test";
import "../../native/file-system/FileSystem.web";
import { FileSystem } from "../../native/file-system/FileSystem.native";
import { files } from "./files";

it("indexes encoded photos only after a host write in the app folder", async () => {
  const { File, Paths } = await files();
  const target = new File(Paths.cache, "photo.jpg");
  const writePhoto = (uri: string) => FileSystem.writeAsString(uri, "pixels");
  await expect(
    new File("file:///cache/browser/foreign.jpg").writeFromHost(writePhoto),
  ).rejects.toThrow("folder");
  await expect(target.writeFromHost(async () => {})).rejects.toThrow("did not create");
  expect(target.exists).toBe(false);
  await target.writeFromHost(writePhoto);
  expect(new File(target.uri).size).toBe(6);
  await expect(target.writeFromHost(writePhoto)).rejects.toThrow("already exists");
  expect(await target.text()).toBe("pixels");
  target.delete();
});
