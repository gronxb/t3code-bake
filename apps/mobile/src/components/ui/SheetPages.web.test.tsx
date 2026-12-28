/** @jsxImportSource react */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { pageOffset, SheetPages } from "./SheetPages";

const WIDTH = 400;
const later = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

afterEach(() => {
  vi.useRealTimers();
});
const page = (key: string) => ({
  key,
  title: key,
  onBack: () => {},
  children: <span data-name={key} />,
});
const layer = (name: string) =>
  document.querySelector<HTMLElement>(`[data-name="${name}"]`)?.parentElement ?? null;
const isHidden = (name: string) => layer(name)!.className.split(" ").includes("hidden");

const movedBy = (name: string) =>
  Number(
    /(?:translateX?|translate3d)\((-?[\d.]+)px|matrix\(1, 0, 0, 1, (-?[\d.]+)/
      .exec(layer(name)!.style.transform)
      ?.slice(1)
      .find(Boolean) ?? 0,
  );

let close: () => void;
let show: (...keys: ReadonlyArray<string>) => Promise<void>;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // What jsdom has not: a layout. Every box is as wide as a phone's sheet.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.assign(document, { fonts: new EventTarget(), getAnimations: () => [] });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  const box = document.createElement("style");
  box.textContent = `div { width: ${WIDTH}px; height: 700px }`;
  document.head.replaceChildren(box);
  document.body.replaceChildren();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  close = () => act(() => root.unmount());
  show = (...keys) => {
    const pages = keys.map(page);
    return act(async () =>
      root.render(
        <SheetPages pages={pages}>
          <span data-name="form" />
        </SheetPages>,
      ),
    );
  };
  await show();
  await later(50);
});
afterEach(() => {
  close();
  vi.restoreAllMocks();
});

it("moves the new page the whole way and the one below it a third of it", () => {
  expect([2, 1, 0.5, 0, -0.5, -1, -2].map((depth) => pageOffset(depth, 400))).toEqual([
    400, 400, 200, 0, -60, -120, -120,
  ]);
});

it("shows both pages while one slides in, then the top one alone", async () => {
  const form = layer("form");
  await show("a");
  await later(60);
  expect([isHidden("form"), isHidden("a")]).toEqual([false, false]);
  const [form1, a1] = [movedBy("form"), movedBy("a")];
  expect(a1).toBeGreaterThan(0);
  expect(a1).toBeLessThan(WIDTH);
  // The page below has gone the same share of its shorter way.
  expect(form1).toBeCloseTo(-0.3 * (WIDTH - a1), 1);
  await later(900);
  expect([isHidden("form"), isHidden("a")]).toEqual([true, false]);
  expect(layer("form")).toBe(form);
  expect(movedBy("a")).toBe(0);
});

it("keeps a closed page until it has slid out", async () => {
  await show("a");
  await later(900);
  const a = layer("a");
  await show();
  await later(60);
  expect(layer("a")).toBe(a);
  expect(isHidden("form")).toBe(false);
  await later(900);
  expect(layer("a")).toBeNull();
  expect(isHidden("form")).toBe(false);
});

it("brings a page back that is opened again on its way out", async () => {
  await show("a");
  await later(900);
  await show();
  await later(60);
  await show("a");
  await later(900);
  expect(document.querySelectorAll('[data-name="a"]')).toHaveLength(1);
  expect([isHidden("form"), isHidden("a")]).toEqual([true, false]);
});
