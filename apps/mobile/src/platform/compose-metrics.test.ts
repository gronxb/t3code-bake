import { expect, it } from "vite-plus/test";

import {
  dialogWidth,
  elevationShadow,
  interactiveMargin,
  menuOrigin,
  sliderTicks,
} from "./compose-metrics";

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

it("lets a shadow fall further the lower its surface stands, as Android's light does", () => {
  const phone = { width: 450, height: 900 };
  // The light is 500 above the page: 5 / (500 - 5) of the way down, and of the light's radius of 800.
  expect(elevationShadow(5, 792, phone)).toBe(
    "0px 8px 8.1px 0px rgba(0, 0, 0, 0.19), 0px 0px 2.5px 0px rgba(0, 0, 0, 0.039)",
  );
  expect(elevationShadow(5, 0, phone)).toContain("0px 0px 8.1px 0px");
  // A larger screen has its light higher, whichever way it is held.
  expect(elevationShadow(5, 0, { width: 1350, height: 900 })).toContain("0px 0px 6px 0px");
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

it("keeps a dialog as wide as Android does", () => {
  expect(dialogWidth({ width: 412, height: 915 })).toBe(320);
  // A phone on its side is still a phone.
  expect(dialogWidth({ width: 915, height: 412 })).toBe(320);
  expect(dialogWidth({ width: 1100, height: 760 })).toBe(560);
  expect(dialogWidth({ width: 300, height: 600 })).toBe(300);
});

it("lets a menu grow from its control", () => {
  expect(menuOrigin({ x: 300, width: 40 }, 100, 240)).toBeCloseTo(220 / 240);
  expect(menuOrigin({ x: 10, width: 400 }, 100, 200)).toBe(0.5);
  expect(menuOrigin({ x: 0, width: 40 }, 60, 200)).toBe(0);
  expect(menuOrigin({ x: 400, width: 40 }, 60, 200)).toBe(1);
});
