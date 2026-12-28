import { registerWebModule } from "@bake-native/core";
import { afterEach, expect, it, vi } from "vite-plus/test";
import "../../native/file-system/FileSystem.web";
import "../../native/crypto/Crypto.web";
import { FileSystem } from "../../native/file-system/FileSystem.native";
import { files } from "./files";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("keeps camera bytes in the composer cache and releases only temporary capture sources", async () => {
  vi.stubEnv("BAKE_TARGET", "web");
  const photo = "file:///cache/camera-output/capture-231.jpg";
  const movie = URL.createObjectURL(new Blob(["movie"], { type: "video/mp4" }));
  const seen: string[] = [];
  registerWebModule("ActivityResult", {
    async captureMedia(options) {
      const kind = options?.kind ?? "photo";
      seen.push(kind);
      return {
        canceled: false,
        assets: [
          kind === "photo"
            ? { uri: photo, name: "capture-231.jpg" }
            : { uri: movie, name: "clip.mp4", mimeType: "video/mp4" },
        ],
      };
    },
  });
  const { File } = await files();
  await FileSystem.writeAsString(photo, "pixels");
  const { captureFromCamera } = await import("./pickers");
  const first = await captureFromCamera("photo");
  const second = await captureFromCamera("video");
  expect(seen).toEqual(["photo", "video"]);
  if (first.canceled || second.canceled) throw new Error("Missing camera output");
  expect(first.assets[0]).toMatchObject({ type: "image", fileSize: 6 });
  expect(second.assets[0]).toMatchObject({ type: "video", fileSize: 5 });
  expect((await FileSystem.getInfo(photo)).exists).toBe(false);
  await expect(fetch(movie)).rejects.toThrow();
  const image = new File(first.assets[0]!.uri);
  const video = new File(second.assets[0]!.uri);
  expect(await image.text()).toBe("pixels");
  expect(await video.text()).toBe("movie");
  image.delete();
  video.delete();
});
