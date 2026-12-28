/** @jsxImportSource react */
import { Text } from "@bake-native/react";
import { act, createRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  threadReadingPosition,
  resolveThreadWorkGroupInitialScroll,
} from "../features/threads/thread-feed-scroll-position";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { LegendList, useViewabilityAmount, type LegendListRef } from "./list";

const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }));
const work = resolveThreadWorkGroupInitialScroll(rows, {
  rowId: "10",
  offsetWithinRow: 27,
  scrollOffset: 927,
})!;
function MediaRow({ id, sizes }: { id: string; sizes: Map<string, number> }) {
  useViewabilityAmount(
    useCallback(
      ({ sizeVisible }) => {
        sizes.set(id, sizeVisible);
      },
      [id, sizes],
    ),
  );
  return <Text>{id}</Text>;
}

async function withList(
  initial: number | { index: number; viewOffset?: number } | undefined,
  header: number,
  follow: boolean,
  check: (
    list: HTMLElement,
    ref: React.RefObject<LegendListRef | null>,
    draw: (data: typeof rows) => void,
    layout: (nextHeight?: number) => Promise<void>,
    reports: string[][],
    sizes: Map<string, number>,
    heights: Map<string, number>,
  ) => Promise<void>,
) {
  const reports: string[][] = [];
  const sizes = new Map<string, number>();
  const heights = new Map<string, number>();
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
          : (heights.get(this.textContent ?? "") ?? rowHeight),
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
          <LegendList<{ id: string }>
            ref={ref}
            renderScrollComponent={NativeScrollView}
            maintainScrollAtEnd={follow}
            data={data}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) =>
              initial === undefined ? (
                <MediaRow id={item.id} sizes={sizes} />
              ) : (
                <Text>{item.id}</Text>
              )
            }
            {...(initial === undefined
              ? {
                  onViewableItemsChanged: ({ viewableItems }) =>
                    reports.push(viewableItems.map(({ item }) => item.id)),
                }
              : { initialScrollIndex: initial })}
            contentContainerStyle={{ paddingTop: header }}
          />,
        ),
      );
    draw(rows);
    const list = page.querySelector<HTMLElement>('[role="list"]')!;
    Object.defineProperty(list, "clientHeight", { get: () => height });
    const layout = async (nextHeight = height) =>
      act(async () => {
        height = nextHeight;
        window.dispatchEvent(new Event("resize"));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
    await layout();
    await check(list, ref, draw, layout, reports, sizes, heights);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
}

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
  await withList(initial, header, follow, async (list, ref, draw, layout) => {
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
    await layout(360);
    expect(list.scrollTop).toBe(70);
  });
});

it("updates visible pull requests on mount, resize, replacement and measurement without a scroll", async () => {
  await withList(undefined, 0, false, async (list, ref, draw, layout, reports, sizes) => {
    expect.soft(reports.at(-1)).toEqual(["0", "1", "2"]);
    await layout(360);
    expect.soft(sizes.get("3")).toBe(40);
    expect.soft(reports.at(-1)).toEqual(["0", "1", "2", "3"]);
    const next = [{ id: "new" }, ...rows.slice(1)];
    draw(next);
    await layout();
    expect.soft(reports.at(-1)).toEqual(["new", "1", "2", "3"]);
    ref.current!.setItemSize("new", { width: 360, height: 250 });
    await layout();
    expect.soft(reports.at(-1)).toEqual(["new", "1", "2"]);
    const count = reports.length;
    draw([...next]);
    await layout();
    expect(reports).toHaveLength(count);
    expect(list.scrollTop).toBe(0);
    await layout(0);
    expect(reports.at(-1)).toEqual([]);
    expect(sizes.get("1")).toBe(0);
    await layout(360);
    expect(reports.at(-1)).toEqual(["new", "1", "2"]);
  });
});

it("refreshes visible rows after clearing measured sizes without a scroll or resize", async () => {
  await withList(undefined, 0, false, async (list, ref, _draw, _layout, reports, sizes) => {
    const frame = () =>
      act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
    const api = ref.current!;
    api.setItemSize("0", { width: 360, height: 200 });
    await frame();
    expect(reports.at(-1)).toEqual(["0", "1"]);
    expect(sizes.get("2")).toBe(0);
    const count = reports.length;
    api.clearCaches({ mode: "sizes" });
    await frame();
    expect(api.getState().positionByKey("2")).toBe(200);
    expect.soft(sizes.get("2")).toBe(100);
    expect.soft(reports.at(-1)).toEqual(["0", "1", "2"]);
    api.clearCaches({ mode: "sizes" });
    await frame();
    expect(reports).toHaveLength(count + 1);
    expect(list.scrollTop).toBe(0);
  });
});

it("moves media visibility with keyed rows even when their total height stays the same", async () => {
  await withList(undefined, 0, false, async (list, ref, draw, layout, reports, sizes) => {
    await layout(360);
    const total = ref.current!.getState().totalSize;
    expect(sizes.get("0")).toBe(100);
    expect(sizes.get("3")).toBe(40);
    const positions: number[] = [];
    const state = ref.current!.getState();
    const stop = state.listenToPosition("0", () => positions.push(state.positionByKey("0")!));
    const swapped = [rows[3]!, rows[1]!, rows[2]!, rows[0]!, ...rows.slice(4)];
    draw(swapped);
    await layout();
    expect(ref.current!.getState().totalSize).toBe(total);
    expect(list.scrollTop).toBe(0);
    expect(reports.at(-1)).toEqual(["3", "1", "2", "0"]);
    expect.soft(positions).toEqual([320]);
    draw([...swapped]);
    await layout();
    expect.soft(positions).toEqual([320]);
    expect.soft(sizes.get("0")).toBe(40);
    expect.soft(sizes.get("3")).toBe(100);
    draw(rows);
    await layout();
    stop();
    expect.soft(positions).toEqual([320, 0]);
    expect(sizes.get("0")).toBe(100);
    expect(sizes.get("3")).toBe(40);
  });
});

it.each([
  ["hold", 180],
  ["read", 240],
  ["cancel", 240],
  ["replace", 220],
  ["reader", 230],
  ["different", 240],
  ["later", 240],
] as const)(
  "handles a partially hidden row collapsing above the next message (%s)",
  async (mode, expected) => {
    await withList(
      undefined,
      0,
      false,
      async (list, ref, draw, layout, _reports, _sizes, heights) => {
        act(() => {
          list.scrollTop = 240;
          list.dispatchEvent(new Event("scroll"));
        });
        await layout();
        const api = ref.current!;
        expect(api.anchorVisibleContent({ key: "3", hold: mode !== "read" })).toEqual({
          key: "3",
          offset: -80,
        });
        if (mode === "cancel") api.cancelScroll();
        if (mode === "replace") await api.scrollToOffset({ offset: 220, animated: false });
        if (mode === "reader")
          act(() => {
            list.scrollTop = 230;
            list.dispatchEvent(new Event("scroll"));
          });
        if (mode === "later") {
          await layout();
          await layout();
        }
        heights.set("2", 60);
        const next = rows.slice();
        if (mode === "different") next[3] = { id: "different" };
        draw(next);
        await layout();
        await layout();
        expect(api.getState().positionByKey(next[3]!.id)).toBe(260);
        expect(list.scrollTop).toBe(expected);
      },
    );
  },
);

it("holds the next message in a chat that normally follows the end", async () => {
  await withList(
    { index: 2, viewOffset: -40 },
    16,
    true,
    async (list, ref, draw, layout, _reports, _sizes, heights) => {
      act(() => {
        list.dispatchEvent(new Event("scroll"));
      });
      expect(list.scrollTop).toBe(256);
      act(() => {
        expect(ref.current!.anchorVisibleContent({ key: "3" })).toEqual({ key: "3", offset: -60 });
      });
      heights.set("2", 60);
      draw([...rows]);
      await layout();
      await layout();
      expect(list.scrollTop).toBe(216);
      act(() => {
        list.dispatchEvent(new Event("scroll"));
      });
      expect(ref.current!.anchorVisibleContent({ key: "3", hold: false })).toEqual({
        key: "3",
        offset: -60,
      });
    },
  );
});
