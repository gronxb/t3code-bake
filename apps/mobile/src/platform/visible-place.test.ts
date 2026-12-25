import { describe, expect, it } from "vite-plus/test";

import { RowGeometry } from "./row-geometry";
import {
  movedPlace,
  offsetForPlace,
  reachedRow,
  visiblePlaceOptions,
  visiblePlaces,
} from "./visible-place";

const rowsOf = (keys: string[], sizes: Record<string, number> = {}) => {
  const rows = new RowGeometry(100);
  rows.setRows(keys);
  for (const [key, size] of Object.entries(sizes)) rows.setSize(key, size);
  return rows;
};
const always = () => true;

describe("visiblePlaceOptions", () => {
  it("asks for nothing unless the prop is true or says data", () => {
    for (const prop of [undefined, false, null, {}, { data: false, size: true }])
      expect(visiblePlaceOptions(prop)).toBeUndefined();
    expect(visiblePlaceOptions(true)).toEqual({});
    expect(visiblePlaceOptions({ data: true })).toEqual({ data: true });
  });
});

describe("visiblePlaces", () => {
  it("takes the rows on the screen, and not the header above them", () => {
    const rows = rowsOf(["a", "b", "c", "d"], { a: 40 });
    expect(visiblePlaces(rows, { scroll: 0, height: 200, headerSize: 60 })).toEqual([
      { key: "a", position: 0, top: 60 },
      { key: "b", position: 40, top: 100 },
    ]);
  });

  it("gives a row that is cut by the view's top a negative top", () => {
    const rows = rowsOf(["a", "b", "c"]);
    expect(visiblePlaces(rows, { scroll: 90, height: 100, headerSize: 60 })[0]).toEqual({
      key: "a",
      position: 0,
      top: -30,
    });
  });

  it("finds none in a list without rows", () => {
    expect(visiblePlaces(rowsOf([]), { scroll: 0, height: 200, headerSize: 60 })).toEqual([]);
  });
});

describe("movedPlace", () => {
  const view = { scroll: 0, height: 300, headerSize: 60 };

  it("follows the first visible row to its new index", () => {
    const rows = rowsOf(["a", "b"]);
    const before = visiblePlaces(rows, view);
    rows.setRows(["x", "y", "a", "b"]);
    expect(movedPlace(before, rows, always)).toEqual({ index: 2, top: 60 });
  });

  it("takes the next row when the first is gone or not allowed", () => {
    const rows = rowsOf(["a", "b", "c"]);
    const before = visiblePlaces(rows, view);
    rows.setRows(["x", "y", "b", "c"]);
    expect(movedPlace(before, rows, always)).toEqual({ index: 2, top: 160 });
    expect(movedPlace(before, rows, (index) => index === 3)).toEqual({ index: 3, top: 260 });
  });

  it("leaves the list alone when rows arrive below", () => {
    const rows = rowsOf(["a", "b"]);
    const before = visiblePlaces(rows, view);
    rows.setRows(["a", "b", "c"]);
    expect(movedPlace(before, rows, always)).toBeUndefined();
  });
});

describe("reachedRow", () => {
  it("waits for the row, or for the end of content that is too short for it", () => {
    const at = (scrollOffset: number, contentHeight = 5000) => ({
      scrollOffset,
      contentHeight,
      viewportHeight: 800,
    });
    expect(reachedRow(at(0), 60)).toBe(false);
    expect(reachedRow(at(60), 60)).toBe(true);
    expect(reachedRow(at(40, 840), 60)).toBe(true);
  });
});

describe("offsetForPlace", () => {
  it("moves back by the row's distance from the view's top", () => {
    const host = { scrollOffset: 500, contentHeight: 5000, viewportHeight: 800 };
    expect(offsetForPlace(60, 4500, host)).toBe(440);
    expect(offsetForPlace(-30, 4500, host)).toBe(530);
  });

  it("counts what the row lacks to the top when the host stopped at the end", () => {
    // Content 1000, view 800: the row at 700 stops 500 below the top, and belongs 60 below it.
    const host = { scrollOffset: 200, contentHeight: 1000, viewportHeight: 800 };
    expect(offsetForPlace(60, 300, host)).toBe(640);
  });
});
