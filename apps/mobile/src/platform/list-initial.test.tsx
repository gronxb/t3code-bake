/** @jsxImportSource react */
import { Text } from "@bake-native/react";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { resolveThreadWorkGroupInitialScroll } from "../features/threads/thread-feed-scroll-position";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { LegendList, type LegendListRef } from "./list";

const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }));
const work = resolveThreadWorkGroupInitialScroll(rows, {
  rowId: "10",
  offsetWithinRow: 27,
  scrollOffset: 927,
})!;
it.each([
  [work, 0, 1047],
  [{ index: 10, viewOffset: 12 }, 16, 1024],
  [{ index: 0, viewOffset: 16 }, 16, 0],
  [{ index: 10, viewOffset: 0 }, 16, 1036],
  [10, 16, 1036],
] as const)("restores %j once with header %i", async (initial, header, expected) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.assign(document, { fonts: new EventTarget(), getAnimations: () => [] });
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  let height = 300;
  try {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const rowHeight =
        this.textContent === "2" ? 120 : this.textContent === "" && header ? header : 100;
      return new DOMRect(
        0,
        0,
        360,
        this === page.firstElementChild || this.getAttribute("role") === "list"
          ? height
          : rowHeight,
      );
    });
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (
      this: HTMLElement,
    ) {
      return rectListFrom(this.getBoundingClientRect());
    });
    function rectListFrom(rect: DOMRect): DOMRectList {
      return Object.assign([rect], { item: (index: number) => (index === 0 ? rect : null) });
    }
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((box) => {
      const style = computed(box);
      style.boxSizing = "border-box";
      style.height = box.getBoundingClientRect().height + "px";
      style.width = "360px";
      return style;
    });
    const ref = createRef<LegendListRef>();
    act(() =>
      root.render(
        <LegendList
          ref={ref}
          renderScrollComponent={NativeScrollView}
          data={rows}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <Text>{item.id}</Text>}
          initialScrollIndex={initial}
          contentContainerStyle={{ paddingTop: header }}
        />,
      ),
    );
    const list = page.querySelector<HTMLElement>('[role="list"]')!;
    Object.defineProperty(list, "clientHeight", { get: () => height });
    const layout = async () =>
      act(async () => {
        window.dispatchEvent(new Event("resize"));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
    await layout();
    expect(ref.current!.getState().scrollLength).toBe(300);
    expect(list.scrollTop).toBe(expected);
    act(() => {
      list.scrollTop = 70;
      list.dispatchEvent(new Event("scroll"));
    });
    height = 360;
    await layout();
    expect(list.scrollTop).toBe(70);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
