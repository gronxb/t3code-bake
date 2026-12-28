import { describe, expect, it } from "vite-plus/test";

import { RowGeometry } from "./row-geometry";

describe("RowGeometry", () => {
  it("adds measured heights to estimates", () => {
    const rows = new RowGeometry(10);
    rows.setRows(["a", "b", "c"]);
    expect(rows.total).toBe(30);
    expect(rows.setSize("a", 25)).toBe(true);
    expect(rows.setSize("a", 25)).toBe(false);
    expect([0, 1, 2].map((index) => rows.positionAt(index))).toEqual([0, 25, 35]);
    expect(rows.total).toBe(45);
    expect(rows.positionAt(3)).toBeUndefined();
  });

  it("keeps a row's height when rows are put before it", () => {
    const rows = new RowGeometry(10);
    rows.setRows(["b"]);
    rows.setSize("b", 40);
    expect(rows.total).toBe(40);
    rows.setRows(["a", "b"]);
    expect(rows.positionAt(1)).toBe(10);
    expect(rows.total).toBe(50);
  });

  it("finds the rows in a span", () => {
    const rows = new RowGeometry(10);
    expect(rows.between(0, 100)).toEqual({ start: 0, end: -1 });
    rows.setRows(["a", "b", "c", "d"]);
    expect(rows.between(0, 10)).toEqual({ start: 0, end: 0 });
    expect(rows.between(0, 10.25)).toEqual({ start: 0, end: 1 });
    expect(rows.between(15, 31)).toEqual({ start: 1, end: 3 });
    expect(rows.between(-50, -10)).toEqual({ start: 0, end: 0 });
    rows.clearSizes();
    expect(rows.total).toBe(40);
  });
});

it("tracks changes of geometry independently from the sum and ignores fresh copies of the same keys", () => {
  const rows = new RowGeometry(100);
  rows.setRows(["a", "b", "c"]);
  const before = rows.revision;
  rows.setRows(["a", "b", "c"]);
  expect(rows.setSize("a", 100)).toBe(true);
  expect(rows.sizes.has("a")).toBe(true);
  expect(rows.revision).toBe(before);
  rows.setSize("a", 120);
  rows.setSize("b", 80);
  expect(rows.total).toBe(300);
  expect(rows.positionAt(1)).toBe(120);
  expect(rows.revision).toBeGreaterThan(before);
  const changed = rows.revision;
  rows.setRows(["b", "a", "c"]);
  expect(rows.total).toBe(300);
  expect(rows.positionAt(1)).toBe(80);
  expect(rows.revision).toBeGreaterThan(changed);
  rows.setRows(["b", "a", "c"], 90);
  expect(rows.total).toBe(290);
  rows.clearSizes();
  expect(rows.total).toBe(270);
  rows.setRows(["b", "a"]);
  expect(rows.indexOf("c")).toBeUndefined();
  expect(rows.total).toBe(180);
});
