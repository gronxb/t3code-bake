import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ReviewDiffSurface } from "./ReviewDiffSurface";
import type { NativeReviewDiffViewHandle } from "./nativeReviewDiffViewTypes";

const rows = ["a", "b"].flatMap((fileId) => [
  {
    kind: "file",
    id: fileId,
    fileId,
    filePath: fileId + ".ts",
    changeType: "modified",
    additions: 30,
    deletions: 0,
  },
  ...Array.from({ length: 30 }, (_, i) => ({
    kind: "line",
    id: fileId + ":" + i,
    fileId,
    content: "line " + i,
    change: "add",
    newLineNumber: i + 1,
    oldLineNumber: null,
  })),
]);

it.each([
  [true, false, "none"],
  [false, false, "none"],
  [true, true, "none"],
  [false, true, "none"],
  [false, true, "top"],
  [true, true, "first file"],
  [false, true, "new diff"],
] as const)(
  "places the file below the toolbar without waiting for a scroll echo (animated %s, expanding %s, replacement %s)",
  async (animated, expanding, replacement) => {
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
    const handle = createRef<NativeReviewDiffViewHandle>();
    try {
      const draw = (folded: boolean, key = "original") => {
        root.render(
          <ReviewDiffSurface
            appearanceScheme="light"
            contentWidth={0}
            rowHeight={22}
            contentInsetTop={80}
            contentResetKey={key}
            collapsedFileIdsJson={folded ? JSON.stringify(["b"]) : "[]"}
            rowsJson={JSON.stringify(rows)}
            themeJson="{}"
            nativeViewRef={handle}
          />,
        );
      };
      act(() => draw(expanding));
      const list = page.querySelector<HTMLElement>('[role="list"]')!;
      Object.defineProperty(list, "clientHeight", { value: 300 });
      act(() => draw(expanding));
      await act(async () => {
        if (expanding) draw(false, replacement === "new diff" ? "other" : "original");
        await handle.current!.scrollToFile("b", animated);
        if (replacement === "top") await handle.current!.scrollToTop(false);
        if (replacement === "first file") await handle.current!.scrollToFile("a", false);
      });
      // No measured rows in jsdom. The top spacer and the toolbar cancel each other out.
      expect(list.scrollTop).toBe(replacement === "none" ? 31 * 22 : 0);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);
