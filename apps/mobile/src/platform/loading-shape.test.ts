import { expect, it } from "vite-plus/test";

import { LOADING_SIZE, loadingFrame, loadingPath } from "./loading-shape";

const numbers = (path: string) => path.match(/-?[\d.]+/g)!.map(Number);

it("turns the first shape into the second in 297 ms, then rests until 650 ms", () => {
  expect(loadingFrame(0)).toEqual({ morph: 0, progress: 0, turn: 90, rest: 0 });
  // The spring goes past the end before it stops.
  expect(loadingFrame(278).progress).toBeCloseTo(1.095, 2);
  expect(loadingFrame(296).rest).toBe(0);
  expect(loadingFrame(297)).toEqual({ morph: 1, progress: 0, turn: 180, rest: 353 });
  expect(loadingFrame(649)).toEqual({ morph: 1, progress: 0, turn: 180, rest: 1 });
  expect(loadingFrame(650)).toEqual({ morph: 1, progress: 0, turn: 180, rest: 0 });
});

it("begins again after seven shapes", () => {
  expect(loadingFrame(7 * 650)).toMatchObject({ morph: 0, progress: 0, turn: 0 });
  expect(loadingFrame(28 * 650)).toEqual(loadingFrame(0));
});

/** Width and height of the drawn curves. Their control points lie outside, and differ per morph. */
function drawnSize(path: string): readonly [number, number] {
  const values = numbers(path);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let start = 0; start + 7 < values.length; start += 6) {
    for (let step = 0; step <= 20; step++) {
      const t = step / 20;
      const weights = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
      const at = (axis: number) =>
        weights.reduce((sum, weight, index) => sum + weight * values[start + 2 * index + axis]!, 0);
      xs.push(at(0));
      ys.push(at(1));
    }
  }
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}

it("ends each morph with the outline that the next one starts with", () => {
  for (let morph = 0; morph < 7; morph++) {
    const end = drawnSize(loadingPath({ morph, progress: 1, turn: 0, rest: 0 }));
    const next = drawnSize(loadingPath({ morph: (morph + 1) % 7, progress: 0, turn: 0, rest: 0 }));
    expect(Math.abs(end[0] - next[0])).toBeLessThan(0.1);
    expect(Math.abs(end[1] - next[1])).toBeLessThan(0.1);
  }
});

it("stays inside its box and draws one closed outline at any time", () => {
  for (let time = 0; time < 7 * 650; time += 16) {
    const path = loadingPath(loadingFrame(time));
    expect(path).toMatch(/^M[^MZ]+Z$/);
    for (const value of numbers(path)) {
      expect(value).toBeGreaterThan(0);
      expect(value).toBeLessThan(LOADING_SIZE);
    }
  }
});
