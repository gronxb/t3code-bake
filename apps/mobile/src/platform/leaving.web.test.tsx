/** @jsxImportSource react */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { Leaving } from "./leaving";
import Animated, { FadeOut } from "./reanimated";

const later = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

afterEach(() => {
  vi.useRealTimers();
});
const views = () => [...document.querySelectorAll<HTMLElement>("[data-name]")];
const names = () => views().map((view) => view.dataset.name);
const label = (name: string, fades = true) => (
  <Animated.View key={name} exiting={fades ? FadeOut.duration(150) : undefined}>
    <Animated.View>
      <span data-name={name} />
    </Animated.View>
  </Animated.View>
);

let show: (child: ReturnType<typeof label> | null) => Promise<void>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.replaceChildren();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  show = (child) => act(async () => root.render(<Leaving>{child}</Leaving>));
});

it("fades a view out where it is, then lets it go", async () => {
  await show(label("a"));
  const before = views()[0]!;
  await show(null);
  await later(75);
  expect(views()[0]).toBe(before);
  const moving = before.parentElement!.parentElement!;
  expect(Number(moving.style.opacity)).toBeGreaterThan(0);
  expect(Number(moving.style.opacity)).toBeLessThan(1);
  expect(getComputedStyle(moving).pointerEvents).toBe("none");
  await later(250);
  expect(names()).toEqual([]);
});

it("draws the next view while the last one leaves", async () => {
  await show(label("a"));
  await show(label("b"));
  expect(names()).toEqual(["a", "b"]);
  await show(label("c"));
  expect(names()).toEqual(["a", "b", "c"]);
  await later(350);
  expect(names()).toEqual(["c"]);
});

it("shows a view again that comes back on its way out", async () => {
  await show(label("a"));
  await show(null);
  await later(40);
  await show(label("a"));
  await later(350);
  expect(names()).toEqual(["a"]);
  expect(Number(views()[0]!.parentElement!.parentElement!.style.opacity || 1)).toBe(1);
});

it("lets a view without a motion go at once", async () => {
  await show(label("a", false));
  await show(null);
  expect(names()).toEqual([]);
});
