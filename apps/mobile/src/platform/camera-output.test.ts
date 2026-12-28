import { expect, it } from "vite-plus/test";
import { temporaryCapture } from "./camera-output";

const folder = "file:///tmp/capture-fec98789-f731-4a4a-a23c-334455667788";
const owned = (uri: string) => temporaryCapture(uri, "file:///cache/", "file:///tmp/");

it("identifies the Android file and iOS capture folder after staging", () => {
  expect(owned("file:/cache/camera-output/capture-123.jpg")).toBe(
    "file:///cache/camera-output/capture-123.jpg",
  );
  expect(owned(folder + "/video.mov")).toBe(folder);
  expect(owned(folder + "/photo.jpg")).toBe(folder);
});

it("never cleans up the user's library or another app's result", () => {
  for (const uri of [
    "content://media/11",
    "blob:123",
    "file:///cache/other/capture-123.jpg",
    "file:///cache/camera-output/holiday.jpg",
    folder + "/other.jpg",
    folder + "/../photo.jpg",
    "file:///tmp/capture-backup/photo.jpg",
  ])
    expect(owned(uri)).toBeNull();
});
