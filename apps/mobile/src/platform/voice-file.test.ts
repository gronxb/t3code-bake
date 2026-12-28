import { expect, it } from "vite-plus/test";
import { writeRecordingBlob } from "../../native/file-system/FileSystem.web";
import { files } from "./files";

it("indexes the winning browser export and rejects empty, foreign or mislabeled recordings", async () => {
  const { File, Paths } = await files();
  const target = new File(Paths.cache, "recording-test.m4a");
  const encoded = new Blob([new Uint8Array([0, 1, 2, 3])], { type: "audio/mp4;codecs=mp4a.40.2" });
  await expect(target.indexHostRecording()).rejects.toThrow("did not save");
  await expect(writeRecordingBlob(target.uri, new Blob([], { type: "audio/mp4" }))).rejects.toThrow(
    "M4A",
  );
  await expect(
    writeRecordingBlob(target.uri, new Blob(["other"], { type: "audio/webm" })),
  ).rejects.toThrow("M4A");
  await expect(writeRecordingBlob("file:///cache/../documents/clip.m4a", encoded)).rejects.toThrow(
    "cache",
  );
  await expect(writeRecordingBlob("file:///cache/clip.webm", encoded)).rejects.toThrow("M4A");
  const results = await Promise.allSettled([
    writeRecordingBlob(target.uri, encoded),
    writeRecordingBlob(target.uri, encoded),
  ]);
  expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  await target.indexHostRecording();
  expect(new File(target.uri).size).toBe(4);
  expect(await target.base64()).toBe("AAECAw==");
});
