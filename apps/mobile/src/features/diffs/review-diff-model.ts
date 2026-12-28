// Where the rows of a diff stand and what a line of code is made of, without a renderer. The sizes
// and the order of the layers are those of the native drawing in `modules/t3-review-diff`.
import type { RowGeometry } from "../../platform/row-geometry";
import type {
  NativeReviewDiffRow as Row,
  NativeReviewDiffStyle,
  NativeReviewDiffToken as Token,
} from "./nativeReviewDiffViewTypes";

/** The widths of a code font: one letter, and one letter of a script that takes two columns. */
export interface CodeFont {
  readonly letter: number;
  readonly wide: number;
  readonly lineHeight: number;
}

export interface DiffItem {
  readonly row: Row;
  /** Where the row stands among all rows, the folded ones included. */
  readonly index: number;
  readonly height: number;
}

export interface DiffLayout {
  readonly items: ReadonlyArray<DiffItem>;
  /** The top of each row, and the end of the last one. */
  readonly tops: ReadonlyArray<number>;
  readonly headers: ReadonlyArray<number>;
}

export interface CodePiece {
  readonly text: string;
  readonly color: string | null;
  /** The bits of a token: 1 italic, 2 bold, 4 underlined. */
  readonly fontStyle: number;
  readonly note: boolean;
}
export interface CodeLine {
  readonly pieces: ReadonlyArray<CodePiece>;
  /** The changed words, as places behind the text. */
  readonly marks: ReadonlyArray<{ readonly left: number; readonly width: number }>;
}

const TAB = "    ";
const LINE_END = /[\r\n]+$/;
const PLAIN = /^[ -~]*$/;
const WIDE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u;

export const fileIdOf = (row: Row): string => row.fileId || row.id;

/** The text as it is drawn: one line, and a tab as four spaces. */
export const drawn = (text: string) => text.replace(LINE_END, "").replaceAll("\t", TAB);

const widthOf = (character: string, font: CodeFont) =>
  WIDE.test(character) ? font.wide : font.letter;

export function codeWidth(text: string, font: CodeFont): number {
  if (PLAIN.test(text)) return text.length * font.letter;
  let width = 0;
  for (const character of text) width += widthOf(character, font);
  return width;
}

/** Where each line of `text` starts when it is broken after any letter to stay within `room`. */
function lineStarts(text: string, font: CodeFont, room: number | null): number[] {
  if (room === null || room < font.letter) return [0];
  const starts = [0];
  if (PLAIN.test(text)) {
    const columns = Math.floor(room / font.letter);
    for (let start = columns; start < text.length; start += columns) starts.push(start);
    return starts;
  }
  let at = 0;
  let width = 0;
  for (const character of text) {
    const next = widthOf(character, font);
    if (width > 0 && width + next > room) {
      starts.push(at);
      width = 0;
    }
    width += next;
    at += character.length;
  }
  return starts;
}

function rowHeight(
  row: Row,
  style: Required<Pick<NativeReviewDiffStyle, "rowHeight" | "fileHeaderHeight">>,
  font: CodeFont,
  room: number | null,
  foldedComments: ReadonlySet<string>,
): number {
  if (row.kind === "file") return style.fileHeaderHeight;
  if (row.kind === "notice") return Math.max(style.rowHeight * 2, 44);
  if (row.kind === "comment") return foldedComments.has(row.id) ? 44 : 124;
  if (row.kind === "hunk" || room === null) return style.rowHeight;
  const lines = lineStarts(drawn(row.content ?? ""), font, room).length;
  return style.rowHeight + (lines - 1) * font.lineHeight;
}

/** The rows that are shown: a folded file keeps its header only. */
export function layoutDiff(input: {
  readonly rows: ReadonlyArray<Row>;
  readonly foldedFiles: ReadonlySet<string>;
  readonly foldedComments: ReadonlySet<string>;
  readonly style: Required<Pick<NativeReviewDiffStyle, "rowHeight" | "fileHeaderHeight">>;
  readonly font: CodeFont;
  /** The width that lines are broken at; null keeps each on one line. */
  readonly room: number | null;
}): DiffLayout {
  const items: DiffItem[] = [];
  const tops = [0];
  const headers: number[] = [];
  let top = 0;
  for (const [index, row] of input.rows.entries()) {
    if (row.kind !== "file" && input.foldedFiles.has(fileIdOf(row))) continue;
    if (row.kind === "file") headers.push(items.length);
    const height = rowHeight(row, input.style, input.font, input.room, input.foldedComments);
    items.push({ row, index, height });
    top += height;
    tops.push(top);
  }
  return { items, tops, headers };
}

/**
 * The header that stays at the top of the view, and how far the next one has pushed it out.
 * `topOf` says where the list has a row now: it counts rows that were never drawn with an estimate.
 */
export function stickyHeader(
  { items, headers }: Pick<DiffLayout, "items" | "headers">,
  topOf: (item: number) => number,
  offset: number,
): { readonly item: number; readonly push: number } | null {
  if (headers.length === 0 || offset <= topOf(headers[0]!)) return null;
  let low = 0;
  let high = headers.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (topOf(headers[middle]!) <= offset) low = middle;
    else high = middle - 1;
  }
  const item = headers[low]!;
  // In its own place it needs no copy.
  if (topOf(item) === offset) return null;
  const next = headers[low + 1];
  const room = next === undefined ? Infinity : topOf(next) - offset;
  return { item, push: Math.min(0, room - items[item]!.height) };
}

/** How wide the widest line is, from the edge of the view to the end of its text. */
export function contentWidth(
  items: ReadonlyArray<DiffItem>,
  style: { readonly codeStart: number; readonly codePadding: number },
  font: CodeFont,
): number {
  let widest = 0;
  for (const { row } of items) {
    const text = row.kind === "line" ? row.content : row.kind === "hunk" ? hunkText(row) : "";
    if (text) widest = Math.max(widest, codeWidth(drawn(text), font));
  }
  return style.codeStart + style.codePadding * 2 + widest;
}

export const hunkText = (row: Row): string => row.text || row.content || "";

export function pathText(row: Row): string {
  const { filePath = "", previousPath } = row;
  return previousPath && filePath && previousPath !== filePath
    ? `${previousPath} -> ${filePath}`
    : filePath;
}

/** A line of code as the lines it is broken into, each with its colors and its changed words. */
export function codeLines(
  row: Row,
  tokens: ReadonlyArray<Token> | undefined,
  font: CodeFont,
  room: number | null,
): ReadonlyArray<CodeLine> {
  const source = (row.content ?? "").replace(LINE_END, "");
  const text = drawn(source);
  // Tokens, words and notes are places in the source, where a tab is one letter.
  const place = (offset: number) => {
    const inside = Math.min(Math.max(offset, 0), source.length);
    return source === text ? inside : drawn(source.slice(0, inside)).length;
  };
  const starts = lineStarts(text, font, room);
  const note = row.noteStart == null ? text.length : place(row.noteStart);

  const spans: Array<{ end: number; color: string | null; fontStyle: number }> = [];
  let read = 0;
  for (const token of tokens ?? []) {
    read += token.content.length;
    spans.push({ end: place(read), color: token.color, fontStyle: token.fontStyle ?? 0 });
  }
  spans.push({ end: text.length, color: null, fontStyle: 0 });

  const changed = row.change === "add" || row.change === "delete" ? row.wordDiffRanges : undefined;
  const words = (changed ?? []).map((range) => ({
    start: place(range.start),
    end: place(range.end),
  }));

  let span = 0;
  return starts.map((start, line) => {
    const end = starts[line + 1] ?? text.length;
    const pieces: CodePiece[] = [];
    for (let at = start; at < end;) {
      while (spans[span]!.end <= at) span += 1;
      const { color, fontStyle, end: spanEnd } = spans[span]!;
      const stop = Math.min(end, spanEnd, at < note ? note : end);
      pieces.push({ text: text.slice(at, stop), color, fontStyle, note: at >= note });
      at = stop;
    }
    const marks = words.flatMap((word) => {
      const from = Math.max(start, word.start);
      const to = Math.min(end, word.end);
      if (to <= from) return [];
      return [
        {
          left: codeWidth(text.slice(start, from), font),
          width: codeWidth(text.slice(from, to), font),
        },
      ];
    });
    return { pieces, marks };
  });
}

export function visibleDiffRows(
  geometry: Pick<RowGeometry, "between">,
  top: number,
  insetTop: number,
  height: number,
) {
  // The leading spacer and the toolbar have the same height. Their offsets cancel at the top.
  return geometry.between(top, top + height - insetTop);
}
