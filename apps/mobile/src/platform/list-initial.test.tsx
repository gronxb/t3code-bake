/** @jsxImportSource react */
import { Text } from "@bake-native/react";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  threadReadingPosition,
  resolveThreadWorkGroupInitialScroll,
} from "../features/threads/thread-feed-scroll-position";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { LegendList, type LegendListRef } from "./list";

const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }));
const work = resolveThreadWorkGroupInitialScroll(rows, {
  rowId: "10",
  offsetWithinRow: 27,
  scrollOffset: 927,
})!;
it.each([
  [work, 0, 1047, false],
  [{ index: 10, viewOffset: 12 }, 16, 1024, false],
  [{ index: 0, viewOffset: 16 }, 16, 0, false],
  [{ index: 10, viewOffset: 0 }, 16, 1036, false],
  [10, 16, 1036, false],
  [work, 0, 1027, true],
  [work, 16, 1043, true],
  [{ index: 26, viewOffset: -80 }, 0, 2680, true],
] as const)("restores %j once with header %i", async (initial, header, expected, follow) => {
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
        !follow && this.textContent === "2"
          ? 120
          : this.textContent === "" && header
            ? header
            : 100;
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
    const draw = (data: typeof rows) =>
      act(() =>
        root.render(
          <LegendList
            ref={ref}
            renderScrollComponent={NativeScrollView}
            maintainScrollAtEnd={follow}
            data={data}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => <Text>{item.id}</Text>}
            initialScrollIndex={initial}
            contentContainerStyle={{ paddingTop: header }}
          />,
        ),
      );
    draw(rows);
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
    if (follow) {
      act(() => {
        list.dispatchEvent(new Event("scroll"));
      });
      const saved = threadReadingPosition(ref.current);
      expect(resolveThreadWorkGroupInitialScroll(rows, saved)).toEqual(initial);
      draw([...rows, { id: "next" }]);
      await layout();
      expect(list.scrollTop).toBe(expected);
      if (typeof initial === "number") throw new Error("Expected a saved position");
      expect(ref.current!.anchorVisibleContent({ hold: false })).toEqual({
        key: String(initial.index),
        offset: -initial.viewOffset,
      });
      act(() => {
        list.scrollTop = 2800 + header;
        list.dispatchEvent(new Event("scroll"));
      });
      expect(threadReadingPosition(ref.current)).toBeUndefined();
      draw([...rows, { id: "next" }, { id: "latest" }]);
      await layout();
      expect(list.scrollTop).toBe(2900 + header);
    }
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
