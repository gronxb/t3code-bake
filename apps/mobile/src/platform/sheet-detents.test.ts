import { expect, it } from "vite-plus/test";

import { sheetHeightAfterDrag, sheetHeights } from "./sheet-detents";

const heights = sheetHeights([0.5, 0.9], 800);

it("rests at the nearest height after a slow drag", () => {
  expect(heights).toEqual([400, 720]);
  expect(sheetHeightAfterDrag(heights, 0, -200, 0)).toBe(1);
  expect(sheetHeightAfterDrag(heights, 0, -100, 0)).toBe(0);
  expect(sheetHeightAfterDrag(heights, 1, 250, 0)).toBe(0);
});

it("follows a fast drag to the next height, and closes below the lowest", () => {
  expect(sheetHeightAfterDrag(heights, 0, -20, -900)).toBe(1);
  expect(sheetHeightAfterDrag(heights, 1, 20, 900)).toBe(0);
  expect(sheetHeightAfterDrag(heights, 0, 20, 900)).toBe("close");
  expect(sheetHeightAfterDrag(heights, 0, 250, 0)).toBe("close");
});
