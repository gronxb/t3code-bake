import { describe, expect, it } from "vite-plus/test";

import { PINCH_SLOP, PinchTracker } from "./pinch-recognizer";

const twoFingers = () => {
  const tracker = new PinchTracker();
  tracker.down(1, { x: 0, y: 0 });
  tracker.down(2, { x: 100, y: 0 });
  return tracker;
};

describe("PinchTracker", () => {
  it("waits for two pointers and for the slop, then starts at a scale of one", () => {
    const one = new PinchTracker();
    one.down(1, { x: 0, y: 0 });
    expect(one.move(1, { x: 500, y: 0 })).toBe("wait");

    const two = twoFingers();
    expect(two.move(2, { x: 100 + PINCH_SLOP - 1, y: 0 })).toBe("wait");
    expect(two.move(2, { x: 120, y: 0 })).toBe("start");
    expect(two.describe()).toEqual({ x: 60, y: 0, scale: 1, numberOfPointers: 2 });
    expect(two.move(2, { x: 240, y: 0 })).toBe("update");
    expect(two.describe()).toEqual({ x: 120, y: 0, scale: 2, numberOfPointers: 2 });
  });

  it("does not start when both pointers move together", () => {
    const tracker = twoFingers();
    for (let y = 5; y <= 100; y += 5) {
      expect(tracker.move(1, { x: 0, y })).toBe("wait");
      expect(tracker.move(2, { x: 100, y })).toBe("wait");
    }
  });

  it("keeps its scale when a third pointer comes and goes", () => {
    const tracker = twoFingers();
    tracker.move(2, { x: 120, y: 0 });
    tracker.move(2, { x: 240, y: 0 });
    tracker.down(3, { x: 90, y: 400 });
    expect(tracker.describe()).toMatchObject({ scale: 2, numberOfPointers: 3 });
    expect(tracker.up(1)).toBe(false);
    expect(tracker.describe()).toMatchObject({ scale: 2, numberOfPointers: 2 });
  });

  it("ends with the last but one pointer, and only when it had started", () => {
    const started = twoFingers();
    started.move(2, { x: 200, y: 0 });
    expect(started.up(1)).toBe(true);
    expect(started.pointer).toEqual({ id: 2, x: 200, y: 0 });
    expect(started.up(2)).toBe(false);
    expect(started.up(2)).toBe(false);
    expect(started.pointer).toBeUndefined();

    expect(twoFingers().up(1)).toBe(false);
  });

  it("starts anew for the next two pointers", () => {
    const tracker = twoFingers();
    tracker.move(2, { x: 200, y: 0 });
    tracker.up(1);
    tracker.up(2);
    tracker.down(5, { x: 0, y: 0 });
    tracker.down(6, { x: 50, y: 0 });
    expect(tracker.move(6, { x: 60, y: 0 })).toBe("start");
    expect(tracker.describe().scale).toBe(1);
  });
});
