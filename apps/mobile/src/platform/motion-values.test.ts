import { describe, expect, it, vi } from "vite-plus/test";

import {
  cssTransform,
  cubicBezier,
  Easing,
  interpolate,
  makeMutable,
  clampedSpring,
  springTiming,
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

it("moves like a spring and ends at rest", () => {
  // Material's default spring for places: a stiffness of 700 and a damping ratio of 0.9.
  const { duration, easing } = springTiming(700, 0.9);
  const at = (ms: number) => easing(ms / duration);
  expect(at(0)).toBe(0);
  expect(easing(1)).toBeCloseTo(1, 2);
  // The spring's own equation, x'' = -700 (x - 1) - 2 * 0.9 * sqrt(700) x', in small steps.
  let place = 0;
  let speed = 0;
  let highest = 0;
  for (let ms = 1; ms <= duration; ms += 1) {
    for (let step = 0; step < 100; step += 1) {
      speed += (-700 * (place - 1) - 1.8 * Math.sqrt(700) * speed) * 1e-5;
      place += speed * 1e-5;
    }
    highest = Math.max(highest, place);
    expect(at(ms)).toBeCloseTo(place, 2);
  }
  expect(highest).toBeGreaterThan(1);
  const still = springTiming(1600, 1);
  for (let part = 0; part <= 1; part += 0.05) expect(still.easing(part)).toBeLessThanOrEqual(1);
});

it("follows the physics of a spring that stops at its target", () => {
  // The thread rows' spring, the library's default one, and a toss towards the target.
  const rows = { mass: 0.7, damping: 26, stiffness: 330 };
  for (const [distance, config] of [
    [-144, rows],
    [-144, { ...rows, velocity: -2400 }],
    [80, { mass: 1, damping: 40, stiffness: 400, velocity: 3000 }],
  ] as const) {
    const { duration, easing } = clampedSpring(distance, config);
    const velocity = "velocity" in config ? config.velocity : 0;
    let place = 0;
    let speed = velocity;
    let ms = 0;
    while (Math.abs(place) < Math.abs(distance) && ms < 5000) {
      for (let step = 0; step < 100; step += 1) {
        speed +=
          ((-config.stiffness * (place - distance) - config.damping * speed) / config.mass) * 1e-5;
        place += speed * 1e-5;
      }
      ms += 1;
      if (ms < duration) expect(distance * easing(ms / duration)).toBeCloseTo(place, 0);
    }
    expect(Math.abs(ms - duration)).toBeLessThan(2);
    expect(easing(1)).toBeCloseTo(1, 5);
  }
  // Away from the target counts as no speed.
  expect(clampedSpring(100, { ...rows, velocity: -900 }).duration).toBe(
    clampedSpring(100, rows).duration,
  );
  const calm = clampedSpring(100, {});
  for (let part = 0; part < 1; part += 0.05)
    expect(calm.easing(part + 0.05)).toBeGreaterThan(calm.easing(part));
  expect(calm.easing(1)).toBeCloseTo(1, 3);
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
