import { expect, it } from "vite-plus/test";

import { swipeEnd, swipeOffset } from "./swipe-row";

const drag = { left: 0, right: 100, overshootLeft: false, overshootRight: true, friction: 2 };
const end = { left: 0, right: 100, leftThreshold: 0, rightThreshold: 40 };

it("follows the finger, slower past the actions, and not towards a side without any", () => {
  expect(swipeOffset(-60, drag)).toBe(-60);
  expect(swipeOffset(-140, drag)).toBe(-120);
  expect(swipeOffset(-140, { ...drag, overshootRight: false })).toBe(-100);
  expect(swipeOffset(30, drag)).toBe(0);
});

it("opens past the threshold or with a toss, and closes otherwise", () => {
  expect(swipeEnd(-50, 0, 0, end)).toBe(-100);
  expect(swipeEnd(-20, 0, 0, end)).toBe(0);
  expect(swipeEnd(-20, 0, -600, end)).toBe(-100);
  expect(swipeEnd(-90, -100, 0, end)).toBe(-100);
  expect(swipeEnd(-30, -100, 0, end)).toBe(0);
});
