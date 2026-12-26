import { expect, it } from "vite-plus/test";

import { swipeEnd, swipeOffset } from "./swipe-row";

const drag = { left: 0, right: 100, overshootLeft: false, overshootRight: true, friction: 2 };

it("follows the finger, slower past the actions, and not towards a side without any", () => {
  expect(swipeOffset(-60, drag)).toBe(-60);
  expect(swipeOffset(-140, drag)).toBe(-120);
  expect(swipeOffset(-140, { ...drag, overshootRight: false })).toBe(-100);
  expect(swipeOffset(30, drag)).toBe(0);
});

it("opens past the threshold or with a toss, and closes by the same way back", () => {
  const end = { left: 0, right: 100, friction: 1, leftThreshold: 0, rightThreshold: 40 };
  const from = (side: number, translationX: number, velocityX = 0, friction = 1) =>
    swipeEnd({ translationX, velocityX }, side, { ...end, friction });
  expect(from(0, -50)).toBe(-100);
  expect(from(0, -20)).toBe(0);
  expect(from(0, -20, -600)).toBe(-100);
  expect(from(0, -50, 0, 2)).toBe(0);
  // Open: it stays until it was moved back by the threshold, not by half its width.
  expect(from(-1, 39)).toBe(-100);
  expect(from(-1, 41)).toBe(0);
});
