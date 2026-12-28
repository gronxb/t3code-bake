import { RowGeometry } from "../../platform/row-geometry";
import { describe, expect, it } from "vite-plus/test";

import type { NativeReviewDiffRow } from "./nativeReviewDiffSurface";
import {
  codeLines,
  codeWidth,
  contentWidth,
  layoutDiff,
  pathText,
  stickyHeader,
  visibleDiffRows,
} from "./review-diff-model";

const font = { letter: 6, wide: 10, lineHeight: 14 };
const style = { rowHeight: 22, fileHeaderHeight: 56 };
const line = (id: string, content: string, rest: Partial<NativeReviewDiffRow> = {}) =>
  ({ kind: "line", id, fileId: id[0]!, content, change: "context", ...rest }) as const;
const rows: NativeReviewDiffRow[] = [
  { kind: "file", id: "a", fileId: "a", filePath: "a.ts" },
  { kind: "hunk", id: "a:h", fileId: "a", text: "@@ -1 +1 @@" },
  line("a:1", "one"),
  { kind: "comment", id: "a:c", fileId: "a", commentText: "why" },
  { kind: "file", id: "b", fileId: "b", filePath: "b.ts" },
  { kind: "notice", id: "b:n", fileId: "b", text: "Too large" },
];
const layout = (folded: string[] = [], comments: string[] = [], room: number | null = null) =>
  layoutDiff({
    rows,
    foldedFiles: new Set(folded),
    foldedComments: new Set(comments),
    style,
    font,
    room,
  });
const texts = (lines: ReturnType<typeof codeLines>) =>
  lines.map(({ pieces }) => pieces.map((piece) => piece.text).join(""));

describe("the rows of a diff", () => {
  it("gives each kind its height, one after the other", () => {
    expect(layout().tops).toEqual([0, 56, 78, 100, 224, 280, 324]);
    expect(layout([], ["a:c"]).tops).toEqual([0, 56, 78, 100, 144, 200, 244]);
  });

  it("keeps only the header of a folded file, and where each row stands among all", () => {
    const { items, headers } = layout(["a"]);
    expect(items.map(({ row, index }) => [row.id, index])).toEqual([
      ["a", 0],
      ["b", 4],
      ["b:n", 5],
    ]);
    expect(headers).toEqual([0, 1]);
  });

  it("makes room for each line that a long line is broken into", () => {
    const long = (content: string) =>
      layoutDiff({
        rows: [line("a:1", content)],
        foldedFiles: new Set(),
        foldedComments: new Set(),
        style,
        font,
        room: 60,
      }).tops[1];
    expect(["", "x".repeat(10), "x".repeat(11), "x".repeat(21)].map(long)).toEqual([
      22, 22, 36, 50,
    ]);
  });
});

describe("the header at the top of the view", () => {
  const at = (offset: number) => stickyHeader(layout(), (item) => layout().tops[item]!, offset);
  it("is a copy only while the header itself is out of its place", () => {
    expect(at(-10)).toBeNull();
    expect(at(0)).toBeNull();
    expect(at(1)).toEqual({ item: 0, push: 0 });
    expect(at(224)).toBeNull();
    expect(at(230)).toEqual({ item: 4, push: 0 });
  });

  it("is pushed out by the next one", () => {
    expect(at(168)).toEqual({ item: 0, push: 0 });
    expect(at(200)).toEqual({ item: 0, push: -32 });
  });
});

describe("a line of code", () => {
  it("takes the colors of its tokens, and none after the last one", () => {
    const [code] = codeLines(
      line("a:1", "const a"),
      [
        { content: "const", color: "#f00", fontStyle: 2 },
        { content: " ", color: null, fontStyle: null },
      ],
      font,
      null,
    );
    expect(code!.pieces).toEqual([
      { text: "const", color: "#f00", fontStyle: 2, note: false },
      { text: " ", color: null, fontStyle: 0, note: false },
      { text: "a", color: null, fontStyle: 0, note: false },
    ]);
  });

  it("marks changed words in added and deleted lines only", () => {
    const wordDiffRanges = [{ start: 2, end: 5 }];
    const marks = (change: "add" | "context") =>
      codeLines(line("a:1", "a bcd", { change, wordDiffRanges }), undefined, font, null)[0]!.marks;
    expect(marks("add")).toEqual([{ left: 12, width: 18 }]);
    expect(marks("context")).toEqual([]);
  });

  it("breaks a line, its colors and its marks at the same letter", () => {
    const row = line("a:1", "abcdefgh", {
      change: "delete",
      wordDiffRanges: [{ start: 3, end: 6 }],
    });
    const lines = codeLines(row, [{ content: "abcdefgh", color: "#0f0", fontStyle: 0 }], font, 30);
    expect(texts(lines)).toEqual(["abcde", "fgh"]);
    expect(lines.map(({ marks }) => marks)).toEqual([
      [{ left: 18, width: 12 }],
      [{ left: 0, width: 6 }],
    ]);
    expect(lines[1]!.pieces[0]!.color).toBe("#0f0");
  });

  it("draws a tab as four spaces and still finds the words after it", () => {
    const row = line("a:1", "\tif x\r\n", {
      change: "add",
      wordDiffRanges: [{ start: 1, end: 3 }],
    });
    const [code] = codeLines(row, [{ content: "\tif", color: "#00f", fontStyle: 0 }], font, null);
    expect(code!.pieces.map(({ text, color }) => [text, color])).toEqual([
      ["    if", "#00f"],
      [" x", null],
    ]);
    expect(code!.marks).toEqual([{ left: 24, width: 12 }]);
  });

  it("sets the note of a cut line apart", () => {
    const [code] = codeLines(line("a:1", "abc [9 more]", { noteStart: 4 }), undefined, font, null);
    expect(code!.pieces.map(({ text, note }) => [text, note])).toEqual([
      ["abc ", false],
      ["[9 more]", true],
    ]);
  });

  it("gives an empty line one line without text", () => {
    expect(codeLines(line("a:1", ""), [], font, 30)).toEqual([{ pieces: [], marks: [] }]);
  });

  it("counts letters of two columns with their own width, and never cuts one in half", () => {
    expect(codeWidth("ab한글", font)).toBe(32);
    expect(codeWidth("😀", font)).toBe(10);
    expect(texts(codeLines(line("a:1", "한글a😀b"), undefined, font, 26))).toEqual([
      "한글a",
      "😀b",
    ]);
  });
});

it("is as wide as its widest line or hunk", () => {
  const start = { codeStart: 50, codePadding: 7 };
  expect(contentWidth(layout().items, start, font)).toBe(64 + 11 * 6);
  expect(contentWidth(layout(["a", "b"]).items, start, font)).toBe(64);
});

it("names both paths of a moved file", () => {
  expect(pathText({ kind: "file", id: "a", filePath: "b", previousPath: "a" })).toBe("a -> b");
  expect(pathText({ kind: "file", id: "a", filePath: "b", previousPath: "b" })).toBe("b");
  expect(pathText({ kind: "file", id: "a", filePath: "b", previousPath: null })).toBe("b");
});

it("reports the file at the sticky header under the review toolbar", () => {
  const { items } = layout();
  const geometry = new RowGeometry(22);
  geometry.setRows(items.map(({ row }) => row.id));
  for (const { row, height } of items) geometry.setSize(row.id, height);
  expect(visibleDiffRows(geometry, 223, 64, 100)).toEqual({ start: 3, end: 4 });
  expect(visibleDiffRows(geometry, 224, 64, 100)).toEqual({ start: 4, end: 4 });
  expect(visibleDiffRows(geometry, 224, 0, 100)).toEqual({ start: 4, end: 5 });
});
