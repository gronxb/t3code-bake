import type { ViewRef } from "@bake-native/react";
import { expect, it } from "vite-plus/test";

import { measure } from "./reanimated";

const layout = { x: 4, y: 8, width: 300, height: 150 };
const view: ViewRef = {
  setTransform() {},
  setOpacity() {},
  measureInWindow: (callback) => callback(90, 700, 300, 44),
};

it("measures nothing before the first layout", () => {
  expect(measure({ current: view, layout: null })).toBeNull();
});

it("gives the last layout without a view", () => {
  expect(measure({ current: null, layout })).toEqual(layout);
});

it("gives the size of now when the view's layout event is still to come", () => {
  expect(measure({ current: view, layout })).toEqual({ ...layout, height: 44 });
});
