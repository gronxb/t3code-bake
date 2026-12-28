import type { LegendListRef } from "../../platform/list";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { THREAD_LIST_SHELF_SPACER_KEY, useThreadListShelfAnchor } from "./thread-list-shelf-anchor";

it("fits the shelf to the last row measurements once and drops pending work on unmount", async () => {
  const frames = new Set<FrameRequestCallback>();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    frames.add(fn);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => frames.clear());
  const listeners = new Map<string, () => void>();
  const sizes = new Map([[THREAD_LIST_SHELF_SPACER_KEY, 25]]);
  const state = {
    scrollLength: 600,
    contentLength: 600,
    sizes,
    positionAtIndex: () => 0,
    indexByKey: () => 0,
    listen(name: string, callback: () => void) {
      listeners.set(name, callback);
      return () => listeners.delete(name);
    },
  };
  const setItemSize = vi.fn((key: string, size: { height: number }) => {
    sizes.set(key, size.height);
    listeners.get("totalSize")?.();
  });
  const listRef = { current: { getState: () => state, setItemSize } as unknown as LegendListRef };
  let anchor!: ReturnType<typeof useThreadListShelfAnchor>;
  function Screen() {
    anchor = useThreadListShelfAnchor({
      listMounted: true,
      listRef,
      estimatedItemSize: 64,
      nativeTopInset: 0,
      paddingBottom: 16,
      hasShelves: true,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Screen />));
    anchor.sync();
    state.contentLength = 480;
    listeners.get("totalSize")?.();
    await Promise.resolve();
    state.contentLength = 385;
    listeners.get("footerSize")?.();
    await Promise.resolve();
    expect(setItemSize).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
    for (const frame of frames) {
      frames.delete(frame);
      frame(0);
    }
    expect(anchor.store.getSnapshot()).toBe(240);
    expect(setItemSize).toHaveBeenCalledExactlyOnceWith(THREAD_LIST_SHELF_SPACER_KEY, {
      width: 0,
      height: 240,
    });
    expect(frames.size).toBe(0);
    listeners.get("headerSize")?.();
    expect(frames.size).toBe(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(frames.size).toBe(0);
  expect(listeners.size).toBe(0);
});
