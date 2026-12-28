import { expect, it } from "vite-plus/test";
import { readPhotoBlob, writePhotoBlob } from "../../native/file-system/FileSystem.web";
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

it("stores encoded bytes without a string conversion and never overwrites a concurrent save", async () => {
  const { File, Paths } = await files();
  const target = new File(Paths.cache, "encoded.png");
  const pixels = new Blob([new Uint8Array([0, 255, 128])], { type: "image/png" });
  await expect(writePhotoBlob("file:///cache/../documents/test.png", pixels)).rejects.toThrow(
    "cache",
  );
  await target.writeFromHost(async (uri) => {
    const results = await Promise.allSettled([
      writePhotoBlob(uri, pixels),
      writePhotoBlob(uri, pixels),
    ]);
    expect(results.map((value) => value.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
  expect(target.size).toBe(3);
  expect(readPhotoBlob(target.uri).type).toBe("image/png");
  expect([...new Uint8Array(await readPhotoBlob(target.uri).arrayBuffer())]).toEqual([0, 255, 128]);
  target.delete();
});

it("keeps an open video blob readable when its cache entry is replaced", async () => {
  const { File, Paths } = await files();
  const target = new File(Paths.cache, "clip.webm");
  const bytes = new Uint8Array([0, 128, 255, 64]);
  await target.writeFromHost((uri) =>
    writePhotoBlob(uri, new Blob([bytes], { type: "video/webm" })),
  );
  const video = readPhotoBlob(target.uri);
  await FileSystem.writeAsString(target.uri, "replacement");
  expect(video.type).toBe("video/webm");
  expect(new Uint8Array(await video.arrayBuffer())).toEqual(bytes);
  expect(await readPhotoBlob(target.uri).text()).toBe("replacement");
});
