import type { LayoutChangeEvent } from "@bake-native/react";
import { expect, it } from "vite-plus/test";

import { textLineCount } from "./text-lines";

const laidOut = (height: number) =>
  ({ nativeEvent: { layout: { x: 0, y: 0, width: 200, height } } }) as LayoutChangeEvent;

it("counts lines although a host rounds heights to whole device pixels", () => {
  expect(textLineCount(laidOut(17), 17)).toBe(1);
  expect(textLineCount(laidOut(34.29), 17)).toBe(2);
  expect(textLineCount(laidOut(71.62), 18)).toBe(4);
  expect(textLineCount(laidOut(90.29), 18)).toBe(5);
});

it("never says that a text has no line", () => {
  expect(textLineCount(laidOut(0), 17)).toBe(1);
});
