import { describe, expect, it, vi } from "vite-plus/test";

import {
  cssTransform,
  cubicBezier,
  Easing,
  interpolate,
  makeMutable,
  watch,
  withTiming,
  type MotionClock,
} from "./motion-values";

function manualClock(reduced = false) {
  let time = 0;
  let pending: (() => void) | null = null;
  const clock: MotionClock = {
    now: () => time,
    frame(step) {
      pending = step;
      return () => {
        if (pending === step) pending = null;
      };
    },
    reducedMotion: () => reduced,
  };
  return {
    clock,
    advance(ms: number) {
      time += ms;
      const step = pending;
      pending = null;
      step?.();
    },
  };
}

describe("a shared value", () => {
  it("moves to the target over the duration and then reports the end", () => {
    const { clock, advance } = manualClock();
    const value = makeMutable(0, clock);
    const done = vi.fn();
    value.set(withTiming(10, { duration: 100, easing: Easing.linear }, done));
    advance(50);
    expect(value.get()).toBe(5);
    expect(done).not.toHaveBeenCalled();
    advance(50);
    expect(value.get()).toBe(10);
    expect(done.mock.calls).toEqual([[true]]);
  });

  it("stops the running animation when it is set, once", () => {
    const { clock, advance } = manualClock();
    const value = makeMutable(0, clock);
    const done = vi.fn();
    value.set(withTiming(10, { duration: 100 }, done));
    advance(50);
    value.set(3);
    advance(50);
    expect(value.get()).toBe(3);
    expect(done.mock.calls).toEqual([[false]]);
  });

  it("jumps to the target when the person asked for less motion", () => {
    const value = makeMutable(0, manualClock(true).clock);
    value.set(withTiming(10));
    expect(value.get()).toBe(10);
  });
});

describe("watch", () => {
  it("follows only the values that the last run read", () => {
    const first = makeMutable(true);
    const second = makeMutable(1);
    const seen: Array<number> = [];
    const { initial, stop } = watch(
      () => (first.value ? 0 : second.value),
      (result) => seen.push(result),
    );
    expect(initial).toBe(0);
    second.set(2);
    first.set(false);
    second.set(3);
    stop();
    second.set(4);
    expect(seen).toEqual([2, 3]);
  });
});

describe("curves", () => {
  it("keeps the ends and the middle", () => {
    expect(cubicBezier(0.42, 0, 0.58, 1)(0.5)).toBeCloseTo(0.5, 5);
    expect(Easing.out(Easing.cubic)(1)).toBe(1);
    expect(interpolate(2, [0, 1], [0, 10], "clamp")).toBe(10);
    expect(interpolate(2, [0, 1], [0, 10])).toBe(20);
    expect(interpolate(1.5, [0, 1, 2], [0, 10, 0])).toBe(5);
  });
});

it("writes a list of transform steps as CSS, in their order", () => {
  expect(
    cssTransform([
      { translateX: 4.5 },
      { translateY: "-50%" },
      { scale: 0.9 },
      { rotate: "45deg" },
    ]),
  ).toBe("translateX(4.5px) translateY(-50%) scale(0.9) rotate(45deg)");
  expect(cssTransform([])).toBe("none");
});
