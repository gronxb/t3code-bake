import { expect, it } from "vite-plus/test";

import { interactiveMargin, sliderTicks } from "./compose-metrics";

it("keeps 48 points for a control that is smaller, but not when the screen gives its size", () => {
  expect(interactiveMargin({ minHeight: 40, minWidth: 58 })).toEqual({
    marginVertical: 4,
    marginHorizontal: 0,
  });
  expect(interactiveMargin({ width: 40, height: 40 })).toEqual({
    marginVertical: 4,
    marginHorizontal: 4,
  });
  expect(interactiveMargin({ width: 48, height: 48 })).toBeUndefined();
  expect(interactiveMargin({ minHeight: 48, width: "100%" })).toBeUndefined();
});

it("puts a dot at each step and at the end, and none at the thumb", () => {
  expect(sliderTicks({ width: 116, steps: 3, fraction: 0.5 })).toEqual([
    { center: 8, active: true },
    { center: 33, active: true },
    { center: 83, active: false },
    { center: 108, active: false },
  ]);
  expect(sliderTicks({ width: 116, steps: 0, fraction: 0.5 })).toEqual([
    { center: 108, active: false },
  ]);
  expect(sliderTicks({ width: 116, steps: 0, fraction: 1 })).toEqual([]);
  expect(sliderTicks({ width: 0, steps: 3, fraction: 0.5 })).toEqual([]);
});
