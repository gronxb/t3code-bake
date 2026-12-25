import { expect, it } from "vite-plus/test";

import { hatchPath } from "./hatch-path";

it("draws the lines of a 6 by 6 tile, cut at the box", () => {
  expect(hatchPath(0, 12, 6)).toBe("M0 6L6 0M6 6L12 0");
  expect(hatchPath(3, 9, 4)).toBe("M3 3L6 0M8 4L9 3");
});

it("draws nothing without room", () => {
  expect(hatchPath(5, 5, 10)).toBe("");
  expect(hatchPath(0, 20, 0)).toBe("");
});
