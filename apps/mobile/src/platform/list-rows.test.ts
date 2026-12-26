import { describe, expect, it } from "vite-plus/test";

import { listRows, nearEnd, rowsInView } from "./list-rows";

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

describe("rowsInView", () => {
  it("fills a view that starts and ends inside a row, and never asks for less than the default", () => {
    expect(rowsInView(22 * 40, 22)).toBeGreaterThanOrEqual(41);
    expect(rowsInView(22 * 40 + 1, 22)).toBeGreaterThanOrEqual(42);
    expect(rowsInView(300, 40)).toBe(24);
    expect(rowsInView(0, 22)).toBe(24);
  });
});
