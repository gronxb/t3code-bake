import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ReviewDiffSurface } from "./ReviewDiffSurface";
import type { NativeReviewDiffViewHandle } from "./nativeReviewDiffViewTypes";

function mountPage() {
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
  return { page, root };
}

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
  [false, true, "stays folded"],
] as const)(
  "places the file below the toolbar without waiting for a scroll echo (animated %s, expanding %s, replacement %s)",
  async (animated, expanding, replacement) => {
    const { page, root } = mountPage();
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
        if (expanding && replacement !== "stays folded")
          draw(false, replacement === "new diff" ? "other" : "original");
        await handle.current!.scrollToFile("b", animated);
        if (replacement === "top") await handle.current!.scrollToTop(false);
        if (replacement === "first file") await handle.current!.scrollToFile("a", false);
      });
      if (replacement === "stays folded") {
        // Three spacer/header slots and 31 rows, clamped to the folded end.
        expect(list.scrollTop).toBe(34 * 22 - 300);
        act(() => {
          list.scrollTop = 0;
          list.dispatchEvent(new Event("scroll"));
        });
        act(() => draw(false));
      }
      // No measured rows in jsdom. The top spacer and the toolbar cancel each other out.
      expect(list.scrollTop).toBe(replacement === "none" ? 31 * 22 : 0);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);

it.each([60, 201])(
  "reveals successive line links below the toolbar in a %i-line file",
  async (count) => {
    const { page, root } = mountPage();
    const lines = Array.from({ length: count }, (_, index) => ({
      kind: "line",
      id: "line-" + index,
      content: "text",
      change: "context",
      newLineNumber: index + 1,
    }));
    const calls: number[] = [];
    const draw = (target: number) =>
      act(() => {
        root.render(
          <ReviewDiffSurface
            appearanceScheme="light"
            contentWidth={0}
            rowHeight={22}
            contentInsetTop={60}
            contentInsetBottom={18}
            contentResetKey="source.ts"
            initialRowIndex={target}
            rowsJson={JSON.stringify(lines)}
            themeJson="{}"
            style={{ width: 360, height: 300 }}
          />,
        );
      });
    try {
      draw(20);
      const surface = page.firstElementChild as HTMLElement;
      surface.style.boxSizing = "border-box";
      Object.defineProperty(surface, "getClientRects", {
        value: () => [new DOMRect(0, 0, 360, 300)],
      });
      const scroller = surface.lastElementChild as HTMLElement;
      const list = surface.querySelector<HTMLElement>('[role="list"]');
      if (list) Object.defineProperty(list, "clientHeight", { value: 300 });
      Object.defineProperty(scroller, "scrollTo", {
        value: ({ top }: ScrollToOptions) => calls.push(top ?? 0),
      });
      await act(async () => {
        await new Promise(requestAnimationFrame);
      });
      // 300 - 60 - 18 - 22 = 200 available pixels around the selected line.
      if (list) expect(list.scrollTop).toBe(380);
      else expect(calls).toEqual([20 * 22 - 60]);
      draw(30);
      if (list) expect(list.scrollTop).toBe(600);
      else expect(calls).toEqual([380, 30 * 22 - 60]);
      draw(30);
      if (list) expect(list.scrollTop).toBe(600);
      else expect(calls).toEqual([380, 600]);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);

it.each([
  ["a", 0],
  ["b", 300],
] as const)("anchors only the pinned header when folding %s", (file, expected) => {
  const { page, root } = mountPage();
  const draw = (folded: string[]) =>
    act(() => {
      root.render(
        <ReviewDiffSurface
          appearanceScheme="light"
          contentWidth={0}
          rowHeight={22}
          rowsJson={JSON.stringify(rows)}
          themeJson="{}"
          collapsedFileIdsJson={JSON.stringify(folded)}
        />,
      );
    });
  try {
    draw([]);
    const list = page.querySelector<HTMLElement>('[role="list"]')!;
    Object.defineProperty(list, "clientHeight", { value: 300 });
    draw([]);
    act(() => {
      list.scrollTop = 300;
      list.dispatchEvent(new Event("scroll"));
    });
    expect(list.scrollTop).toBe(300);
    draw([file]);
    expect(list.scrollTop).toBe(expected);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});
