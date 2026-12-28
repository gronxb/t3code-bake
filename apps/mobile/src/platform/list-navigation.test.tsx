import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { Text } from "@bake-native/react";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { LegendList, type LegendListRef } from "./list";

const data = Array.from({ length: 30 }, (_, index) => String(index));

it.each([
  [10, 0.3, 0, 940, false, "ready"],
  [12, 0.5, 0, 1100, false, "ready"],
  [18, 0, 45, 1755, false, "ready"],
  [29, 0.5, 0, 2700, false, "ready"],
  [0, 0.5, 0, 0, false, "ready"],
  [8, 0, 0, 800, false, "ready"],
  [10, 0.5, 15, 975, true, "ready"],
  [10, 0.5, 0, 900, false, "early"],
  [10, 0.5, 0, 75, false, "replaced"],
  [10, 0.5, 0, 0, false, "cancelled"],
  [10, 0.5, 0, 0, false, "changed"],
  [10, 0.3, 0, 916, false, "short"],
  [10, 0.3, 0, 1000, false, "tall"],
  [10, 0.3, 0, 44, false, "superseded"],
  [10, 0.3, 0, 940, false, "aborted"],
] as const)(
  "positions row %i at %s with inset %i before a scroll echo (target %i, animated %s, %s)",
  async (index, viewPosition, viewOffset, expected, animated, timing) => {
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
    const ref = createRef<LegendListRef>();
    try {
      const late = ["short", "tall", "superseded", "aborted"].includes(timing);
      const frames = new Map<number, FrameRequestCallback>();
      let frame = 0;
      if (late) {
        vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
          frames.set(++frame, run);
          return frame;
        });
        vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
      }
      let items = data;
      const draw = () =>
        act(() => {
          root.render(
            <LegendList
              renderScrollComponent={NativeScrollView}
              ref={ref}
              data={items}
              keyExtractor={(item) => item}
              contentContainerStyle={{ paddingTop: animated ? 40 : 0 }}
              renderItem={({ item }) => <Text>{item}</Text>}
            />,
          );
        });
      draw();
      const list = page.querySelector<HTMLElement>('[role="list"]')!;
      if (!late && timing !== "ready") {
        await act(async () => {
          await ref.current!.scrollToIndex({ index, viewPosition, viewOffset, animated });
          if (timing === "replaced")
            await ref.current!.scrollToOffset({ offset: 75, animated: false });
          if (timing === "cancelled") ref.current!.cancelScroll();
        });
      }
      if (late) {
        act(() => {
          for (const [id, run] of Array.from(frames)) {
            frames.delete(id);
            run(16);
          }
        });
      }
      if (timing === "changed") items = data.map((item) => "new-" + item);
      Object.defineProperty(list, "clientHeight", { value: 300 });
      draw();
      act(() => {
        list.dispatchEvent(new Event("scroll"));
      });
      expect(ref.current!.getState().scrollLength).toBe(300);
      // jsdom reports zero-size boxes at mount. Supply the known rows and leave the target unmeasured.
      if (late) ref.current!.clearCaches();
      for (const key of data)
        if (!late || key !== String(index))
          ref.current!.setItemSize(key, { width: 360, height: 100 });
      const destinations: ScrollToOptions[] = [];
      if (animated) {
        Object.defineProperty(list, "scrollTo", {
          value: (options: ScrollToOptions) => destinations.push(options),
        });
        ref.current!.getState().partMeasured("headerSize", 40);
        ref.current!.setItemSize("2", { width: 360, height: 120 });
        ref.current!.setItemSize("10", { width: 360, height: 160 });
      }

      if (late || timing === "ready")
        await act(async () => {
          await ref.current!.scrollToIndex({ index, viewPosition, viewOffset, animated });
        });
      if (late) {
        expect(list.scrollTop).toBe(940);
        if (timing === "superseded") await ref.current!.scrollToOffset({ offset: 44 });
        if (timing === "aborted") ref.current!.cancelScroll();
        await act(async () => {
          ref.current!.setItemSize(String(index), {
            width: 360,
            height: timing === "tall" ? 400 : 20,
          });
          for (const run of Array.from(frames.values())) run(32);
        });
      }
      // Animated case: 40px header + 1,020px of rows - 15px inset - half of 140px.
      if (animated) expect(destinations).toEqual([{ top: expected, behavior: "smooth" }]);
      else expect(list.scrollTop).toBe(expected);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  },
);

it("reports equal items at different indices and checks only the viewport on scroll", () => {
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
  const ref = createRef<LegendListRef>();
  const items = Array.from({ length: 10000 }, () => "same");
  const changed = vi.fn();
  try {
    const draw = () =>
      act(() => {
        root.render(
          <LegendList
            ref={ref}
            renderScrollComponent={NativeScrollView}
            data={items}
            renderItem={({ item }) => <Text>{item}</Text>}
            onViewableItemsChanged={changed}
          />,
        );
      });
    draw();
    const list = page.querySelector<HTMLElement>('[role="list"]')!;
    Object.defineProperty(list, "clientHeight", { value: 100 });
    draw();
    const visible = vi.spyOn(ref.current!.getState(), "sizeVisible");
    const scroll = (offset: number) =>
      act(() => {
        list.scrollTop = offset;
        list.dispatchEvent(new Event("scroll"));
      });
    scroll(100);
    expect(changed.mock.lastCall?.[0].viewableItems).toHaveLength(1);
    changed.mockClear();
    visible.mockClear();
    scroll(200);
    expect(visible).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
    scroll(200);
    expect(changed).toHaveBeenCalledTimes(1);
    ref.current!.setItemSize("2", { width: 360, height: 99.75 });
    scroll(200);
    expect(changed.mock.lastCall?.[0].viewableItems).toHaveLength(2);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
