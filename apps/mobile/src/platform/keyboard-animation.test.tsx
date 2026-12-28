import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { useReanimatedKeyboardAnimation } from "./keyboard";

it("tracks keyboard travel in both directions while the command menu is open", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const listeners = new Map<string, Set<(frame: unknown) => void>>();
  vi.stubGlobal("__bakeHostListeners", listeners);
  const root = createRoot(document.createElement("div"));
  let frame!: ReturnType<typeof useReanimatedKeyboardAnimation>;
  function Menu() {
    const animation = useReanimatedKeyboardAnimation();
    useLayoutEffect(() => {
      frame = animation;
    });
    return null;
  }
  const send = (height: number, progress: number) =>
    act(() => {
      for (const notify of listeners.get("__bakeKeyboard") ?? []) {
        notify({ state: height ? "move" : "didHide", height, progress, visible: height > 0 });
      }
    });
  try {
    act(() => root.render(<Menu />));
    const { height, progress } = frame;
    for (const [pixels, fraction] of [
      [75, 0.25],
      [300, 1],
      [150, 0.5],
      [0, 0],
    ] as const) {
      send(pixels, fraction);
      expect(height.value).toBe(pixels ? -pixels : 0);
      expect(progress.value).toBe(fraction);
    }
  } finally {
    send(0, 0);
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
