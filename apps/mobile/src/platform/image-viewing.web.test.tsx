/** @jsxImportSource react */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import ImageViewing from "./image-viewing";

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.stubGlobal("innerWidth", 400);
  vi.stubGlobal("innerHeight", 800);
  window.dispatchEvent(new Event("resize"));
  // Without motion every step is at its end at once.
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  // jsdom has no hit testing. The modal receives the same picture frame as the pointer event.
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => frame() });
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(document, "elementFromPoint");
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const Header = ({ imageIndex }: { imageIndex: number }) => <p>{`picture ${imageIndex}`}</p>;
const draw = () =>
  act(() =>
    root.render(
      <ImageViewing
        images={[{ uri: "a.png" }, { uri: "b.png" }, { uri: "c.png" }]}
        keyExtractor={(_, index) => String(index)}
        imageIndex={0}
        visible
        onRequestClose={() => {}}
        HeaderComponent={Header}
        swipeToCloseEnabled={false}
        doubleTapToZoomEnabled
      />,
    ),
  );
const pictures = () => [...host.querySelectorAll("img")].map((image) => image.getAttribute("src"));
const load = () => {
  for (const image of host.querySelectorAll("img")) {
    Object.defineProperty(image, "naturalWidth", { value: 1000, configurable: true });
    Object.defineProperty(image, "naturalHeight", { value: 750, configurable: true });
    act(() => void image.dispatchEvent(new Event("load")));
  }
};
const frame = () => host.querySelector("img")!.parentElement!;
function point(type: string, x: number, y = 400, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.assign(event, { pointerId, pointerType: "touch", isPrimary: pointerId === 1 });
  act(() => void frame().dispatchEvent(event));
}
const swipe = (from: number, to: number) => {
  point("pointerdown", from);
  act(() => void vi.advanceTimersByTime(20));
  point("pointermove", (from + to) / 2);
  act(() => void vi.advanceTimersByTime(20));
  point("pointermove", to);
  point("pointerup", to);
  act(() => void vi.advanceTimersByTime(1000));
};

it("leaves a swipe starting on a photo to the gallery instead of a browser image drag", () => {
  draw();
  load();
  for (const image of host.querySelectorAll("img")) {
    expect(image.style.pointerEvents).toBe("none");
  }
  swipe(350, 50);
  expect(host.textContent).toContain("picture 1");
});

it("shows a picture once its size is known, and turns to the next one", () => {
  draw();
  expect(pictures()).toEqual(["a.png", "b.png"]);
  expect(frame().style.opacity).toBe("0");
  load();
  expect(frame().style.opacity).toBe("1");
  expect(frame().style.width).toBe("1000px");
  expect(frame().style.transform).toContain("scale(0.4)");

  swipe(350, 50);
  expect(host.textContent).toContain("picture 1");
  expect(pictures()).toEqual(["a.png", "b.png", "c.png"]);
  swipe(50, 350);
  expect(host.textContent).toContain("picture 0");
  // Nothing lies before the first one.
  swipe(50, 350);
  expect(host.textContent).toContain("picture 0");
});

it("zooms with a double tap, moves the header away, and does not turn while zoomed", () => {
  draw();
  load();
  for (const _tap of [1, 2]) {
    point("pointerdown", 100);
    point("pointerup", 100);
    act(() => void vi.advanceTimersByTime(100));
  }
  act(() => void vi.advanceTimersByTime(500));
  expect(frame().style.transform).toMatch(/translate\(500px.*scale\(2\)/);
  const header = host.querySelector("p")!.parentElement!;
  expect(header.style.transform).toContain("-300px");
  swipe(350, 50);
  expect(host.textContent).toContain("picture 0");
  expect(frame().style.transform).toContain("translate(200px");
});
