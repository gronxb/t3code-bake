import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { Text } from "@bake-native/react";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { LegendList, type LegendListRef } from "./list";

const data = Array.from({ length: 30 }, (_, index) => String(index));

it.each([
  [10, 0.3, 0, 940, false],
  [12, 0.5, 0, 1100, false],
  [18, 0, 45, 1755, false],
  [29, 0.5, 0, 2700, false],
  [0, 0.5, 0, 0, false],
  [8, 0, 0, 800, false],
  [10, 0.5, 15, 975, true],
] as const)(
  "positions row %i at %s with inset %i before a scroll echo",
  async (index, viewPosition, viewOffset, expected, animated) => {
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
      const draw = () =>
        act(() => {
          root.render(
            <LegendList
              renderScrollComponent={NativeScrollView}
              ref={ref}
              data={data}
              contentContainerStyle={{ paddingTop: animated ? 40 : 0 }}
              renderItem={({ item }) => <Text>{item}</Text>}
            />,
          );
        });
      draw();
      const list = page.querySelector<HTMLElement>('[role="list"]')!;
      Object.defineProperty(list, "clientHeight", { value: 300 });
      draw();
      act(() => {
        list.dispatchEvent(new Event("scroll"));
      });
      expect(ref.current!.getState().scrollLength).toBe(300);
      for (const key of data) ref.current!.setItemSize(key, { width: 360, height: 100 });
      const destinations: ScrollToOptions[] = [];
      if (animated) {
        Object.defineProperty(list, "scrollTo", {
          value: (options: ScrollToOptions) => destinations.push(options),
        });
        ref.current!.getState().partMeasured("headerSize", 40);
        ref.current!.setItemSize("2", { width: 360, height: 120 });
        ref.current!.setItemSize("10", { width: 360, height: 160 });
      }
      await act(async () => {
        await ref.current!.scrollToIndex({ index, viewPosition, viewOffset, animated });
      });
      // Animated case: 40px header + 1,020px of rows - 15px inset - half of 140px.
      if (animated) expect(destinations).toEqual([{ top: expected, behavior: "smooth" }]);
      else expect(list.scrollTop).toBe(expected);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);
