import { describe, expect, it } from "vite-plus/test";

import { isListAdjustment, listRows, nearEnd } from "./list-rows";

describe("host list adjustments", () => {
  const geometry = (y: number, height: number, viewport = 400) => ({
    contentOffset: { x: 0, y },
    contentSize: { width: 300, height },
    layoutMeasurement: { width: 300, height: viewport },
  });
  it("recognizes growth and shrinkage above a reader away from the end", () => {
    const before = geometry(500, 1200);
    for (const delta of [4, -4, 80, -80]) {
      expect(isListAdjustment(before, geometry(500 + delta, 1200 + delta), false, false)).toBe(
        true,
      );
    }
    expect(isListAdjustment(before, geometry(504, 1200), false, false)).toBe(false);
    expect(isListAdjustment(before, geometry(496, 1204), false, false)).toBe(false);
    expect(isListAdjustment(before, geometry(540, 1204), false, false)).toBe(false);
  });
  it("recognizes simultaneous same-sign resizes above and below the reader within resting jitter", () => {
    const before = geometry(500, 3100);
    // Above grows by +4 while a row below also grows by +20 (total growth +24, anchor shift +4).
    expect(isListAdjustment(before, geometry(504, 3124), false, false)).toBe(true);
    // Above shrinks by -4 while a row below also shrinks by -20 (total growth -24, anchor shift -4).
    expect(isListAdjustment(before, geometry(496, 3076), false, false)).toBe(true);
    // Real drags beyond resting jitter (e.g. 7px or 40px) during larger content growth stay drags.
    expect(isListAdjustment(before, geometry(507, 3300), false, false)).toBe(false);
    expect(isListAdjustment(before, geometry(540, 3300), false, false)).toBe(false);
    expect(isListAdjustment(before, geometry(493, 2900), false, false)).toBe(false);
    expect(isListAdjustment(before, geometry(460, 2900), false, false)).toBe(false);
    // Simultaneous real scroll larger than total content growth still counts as user scroll.
    expect(isListAdjustment(before, geometry(530, 3124), false, false)).toBe(false);
    expect(isListAdjustment(before, geometry(470, 3076), false, false)).toBe(false);
  });
  it("distinguishes following a smaller viewport from clamping to a larger one", () => {
    const before = geometry(800, 1200);
    expect(isListAdjustment(before, geometry(880, 1200, 320), true, true)).toBe(true);
    expect(isListAdjustment(before, geometry(880, 1200, 320), true, false)).toBe(false);
    expect(isListAdjustment(before, geometry(720, 1200, 480), true, false)).toBe(true);
  });
});

describe("listRows", () => {
  it("puts the header before the items and the footer after them", () => {
    const rows = listRows(["a", "b"], { header: true, footer: true, empty: true });
    expect(rows.map((row) => (row.kind === "item" ? row.index : row.kind))).toEqual([
      "header",
      0,
      1,
      "footer",
    ]);
  });

  it("shows the empty part only without items", () => {
    const rows = listRows([], { header: true, footer: false, empty: true });
    expect(rows.map((row) => row.kind)).toEqual(["header", "empty"]);
  });
});

describe("nearEnd", () => {
  it("measures the rest of the content in heights of the view", () => {
    const at = (scrollOffset: number) => ({
      scrollOffset,
      contentHeight: 1000,
      viewportHeight: 200,
    });
    expect(nearEnd(at(699), 0.5)).toBe(false);
    expect(nearEnd(at(700), 0.5)).toBe(true);
  });
});
