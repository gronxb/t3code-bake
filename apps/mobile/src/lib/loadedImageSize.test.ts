import { describe, expect, it } from "vite-plus/test";

import { loadedImageSize } from "./loadedImageSize";

describe("loadedImageSize", () => {
  it("reads the picture's own size", () => {
    expect(loadedImageSize({ target: { naturalWidth: 640, naturalHeight: 480 } })).toEqual({
      width: 640,
      height: 480,
    });
  });

  it("has no size when the event tells none", () => {
    for (const event of [
      undefined,
      null,
      { type: "load" },
      { target: null },
      { target: {} },
      { target: { naturalWidth: 0, naturalHeight: 0 } },
    ])
      expect(loadedImageSize(event)).toBeNull();
  });
});
