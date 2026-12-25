import { describe, expect, it } from "vite-plus/test";

import { panDecision, velocityOf } from "./pan-recognizer";

describe("panDecision", () => {
  it("starts after the distance, or at once with a distance of zero", () => {
    expect(panDecision(6, 7, {})).toBe("wait");
    expect(panDecision(8, 7, {})).toBe("start");
    expect(panDecision(0, 0, { minDistance: 0 })).toBe("start");
  });

  it("starts along one axis and gives up along the other", () => {
    const swipe = { activeOffsetX: [-10, 10], failOffsetY: [-12, 12] } as const;
    expect(panDecision(9, 11, swipe)).toBe("wait");
    expect(panDecision(-11, 0, swipe)).toBe("start");
    expect(panDecision(11, 13, swipe)).toBe("fail");
  });
});

describe("velocityOf", () => {
  it("counts only the last 100 ms", () => {
    const samples = [
      { x: 0, y: 0, time: 0 },
      { x: 500, y: 0, time: 400 },
      { x: 520, y: -10, time: 500 },
    ];
    expect(velocityOf(samples)).toEqual({ x: 200, y: -100 });
    expect(velocityOf(samples.slice(0, 1))).toEqual({ x: 0, y: 0 });
  });
});
