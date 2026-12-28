import { expect, it } from "vite-plus/test";
import { mediaPickerOptions } from "./media-picker-options";

it.each([
  [["videos"], "videos"],
  [["videos", "images"], "all"],
  [["images", "videos"], "all"],
  [["images"], "images"],
] as const)("requests only the selected library types %j", (mediaTypes, kind) => {
  expect(
    mediaPickerOptions({ mediaTypes, allowsMultipleSelection: true, selectionLimit: 3 }),
  ).toEqual({
    kind,
    multiple: true,
    selectionLimit: 3,
  });
});
