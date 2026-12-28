import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
// jsdom has no layout, no fonts to wait for and no animations.
Object.assign(document, { fonts: new EventTarget(), getAnimations: () => [] });
vi.mock("gt-react", () => ({
  msg: (text: string) => text,
  useGT: () => (parts: TemplateStringsArray) => String(parts),
  useMessages: () => (text: string, values?: Record<string, string>) =>
    text.replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? ""),
}));

import type { NativeReviewDiffRow, NativeReviewDiffViewProps } from "./nativeReviewDiffSurface";
import { ReviewDiffSurface } from "./ReviewDiffSurface";

const color = "#112233";
const themeJson = JSON.stringify(
  Object.fromEntries(
    "background text mutedText headerBackground border hunkBackground hunkText addBackground deleteBackground addBar deleteBar addText deleteText warningText warningBackground"
      .split(" ")
      .map((name) => [name, name === "addBackground" ? "#e5f8f5" : color]),
  ),
);
const rows: NativeReviewDiffRow[] = [
  {
    kind: "file",
    id: "a",
    fileId: "a",
    filePath: "src/a.ts",
    changeType: "modified",
    additions: 1200,
    deletions: 0,
  },
  { kind: "hunk", id: "a:h", fileId: "a", text: "@@ -1 +1 @@" },
  {
    kind: "line",
    id: "a:1",
    fileId: "a",
    content: "const a = 1;",
    change: "add",
    oldLineNumber: null,
    newLineNumber: 7,
  },
  { kind: "notice", id: "a:n", fileId: "a", text: "Load this file", actionable: true },
  { kind: "comment", id: "a:c", fileId: "a", commentText: "Why?", commentRangeLabel: "line 7" },
];

/** The diff without a list of its own, as in a review guide: a page without sizes shows all rows. */
function show(first: Partial<NativeReviewDiffViewProps> = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const heard: Array<[string, unknown]> = [];
  const hear =
    (name: string) =>
    ({ nativeEvent }: { nativeEvent: unknown }) =>
      void heard.push([name, nativeEvent]);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const draw = (props: Partial<NativeReviewDiffViewProps>) =>
    act(() =>
      root.render(
        <ReviewDiffSurface
          appearanceScheme="light"
          contentWidth={0}
          rowHeight={22}
          scrollEnabled={false}
          rowsJson={JSON.stringify(rows)}
          themeJson={themeJson}
          tokensResetKey="one"
          onDebug={hear("debug")}
          onToggleFile={hear("file")}
          onToggleViewedFile={hear("viewed")}
          onToggleComment={hear("comment")}
          onPressNotice={hear("notice")}
          onPressLine={hear("line")}
          {...first}
          {...props}
        />,
      ),
    );
  draw({});
  const holding = (text: string) =>
    [...page.querySelectorAll<HTMLElement>("*")].findLast((node) => node.textContent === text);
  const press = (node: Element | null | undefined) => {
    expect(node).toBeTruthy();
    heard.length = 0;
    act(() => node!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return [...heard];
  };
  return { page, heard, draw, holding, press };
}

it("draws each kind of row and tells its owner the rows it has", () => {
  const { page, heard, holding } = show();
  for (const text of [
    "src/a.ts",
    "+1,200",
    "@@ -1 +1 @@",
    "7",
    "const a = 1;",
    "Load this file",
    "Comment on line 7",
    "Why?",
  ])
    expect([text, holding(text) !== undefined]).toEqual([text, true]);
  expect(page.textContent).not.toContain("\u2212");
  expect(heard).toContainEqual(["debug", { message: "surface-content-mounted" }]);
  expect(heard).toContainEqual([
    "debug",
    { message: "rows-decoded", contentResetKey: "", rows: 5 },
  ]);
  expect(heard).toContainEqual([
    "debug",
    { message: "metrics", contentHeight: 56 + 44 + 44 + 124 },
  ]);
});

it("draws decorative diff icons with the original sizes and rounded strokes", () => {
  const { page } = show();
  const icons = [...page.querySelectorAll("svg")].filter((icon) => icon.hasAttribute("stroke"));
  expect(
    icons.map((icon) => [icon.getAttribute("width"), icon.getAttribute("stroke-width")]),
  ).toEqual(
    expect.arrayContaining([
      ["20", "2"],
      ["22", "2"],
      ["22", "1.8"],
      ["16", "1.7"],
    ]),
  );
  for (const icon of icons) {
    const size = icon.getAttribute("width");
    expect(icon.getAttribute("height")).toBe(size);
    expect(icon.getAttribute("viewBox")).toBe(`0 0 ${size} ${size}`);
    expect(icon.getAttribute("stroke-linecap")).toBe("round");
    expect(icon.getAttribute("stroke-linejoin")).toBe("round");
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
});

it("gives a press to the part of the row that was pressed, and to that part only", () => {
  const { page, holding, press } = show();
  expect(press(holding("src/a.ts"))).toEqual([["file", { fileId: "a" }]]);
  expect(press(page.querySelector('[role="checkbox"]'))).toEqual([["viewed", { fileId: "a" }]]);
  expect(press(holding("Load this file"))).toEqual([["notice", { rowId: "a:n", fileId: "a" }]]);
  expect(press(holding("Why?"))).toEqual([["comment", { commentId: "a:c" }]]);
  expect(press(holding("const a = 1;"))).toEqual([
    ["line", { rowId: "a:1", fileId: "a", gesture: "tap", newLineNumber: 7, change: "add" }],
  ]);
});

it("hides the rows of a folded file and the text of a folded comment", () => {
  const { page, draw, holding } = show({ collapsedCommentIdsJson: '["a:c"]' });
  expect(holding("Why?")).toBeUndefined();
  expect(holding("Comment on line 7")).toBeDefined();
  draw({ collapsedFileIdsJson: '["a"]', viewedFileIdsJson: '["a"]' });
  expect(holding("const a = 1;")).toBeUndefined();
  expect(page.querySelector('[role="button"]')?.getAttribute("aria-expanded")).toBe("false");
  expect(page.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
});

it("adds the colors of each patch, answers it, and drops them with their key", () => {
  const { heard, draw, holding } = show();
  const patch = (resetKey: string, chunkIndex: number, tokenColor: string) =>
    JSON.stringify({
      resetKey,
      chunkIndex,
      tokensByRowId: { "a:1": [{ content: "const", color: tokenColor, fontStyle: 2 }] },
    });
  draw({ tokensPatchJson: patch("one", 0, "#ff0000") });
  expect(holding("const")?.style.color).toMatch(/#ff0000|rgb\(255, 0, 0\)/);
  expect(heard.at(-1)).toEqual([
    "debug",
    { message: "tokens-patch-delivered", resetKey: "one", chunkIndex: 0 },
  ]);
  draw({ tokensPatchJson: patch("old", 1, "#00ff00") });
  expect(heard.at(-1)).toEqual([
    "debug",
    { message: "tokens-patch-failed", resetKey: "old", chunkIndex: 1 },
  ]);
  expect(holding("const")).toBeDefined();
  draw({ tokensResetKey: "two" });
  expect(holding("const")).toBeUndefined();
});
