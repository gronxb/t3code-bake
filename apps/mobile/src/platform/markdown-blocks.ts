// The nodes are adapted from BakeNative's registry module enriched-markdown 1.0.8
// (parser.ts), Apache-2.0. remark fills them here: that parser has no nested blocks, images,
// escapes or file links, which this app's messages use.
import { remarkGithubAlerts } from "@t3tools/shared/markdownGithubAlerts";
import { splitMarkdownStreamBlocks } from "@t3tools/shared/markdownStreamBlocks";
import { remarkKeepWindowsProsePaths } from "@t3tools/shared/markdownWindowsPaths";
import { LETTER, RTL_LETTER } from "@t3tools/shared/textDirection";
import type { Definition, ListItem, Nodes, Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { isAppLink } from "./markdown-links";

export interface LinkNode {
  readonly kind: "link";
  readonly url: string;
  /** Found in plain text by `linkRecognition`, not written as a link. */
  readonly recognized: boolean;
  readonly children: readonly InlineNode[];
}
export interface ImageNode {
  readonly kind: "image";
  readonly url: string;
  readonly altText: string;
  readonly title: string;
}
export type InlineNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "strong" | "em" | "strike"; readonly children: readonly InlineNode[] }
  | LinkNode
  | ImageNode;

export type TableAlign = "left" | "right" | "center" | null;
export type AlertKind = "note" | "tip" | "important" | "warning" | "caution";

export interface ListItemNode {
  /** Null for an item without a checkbox. */
  readonly checked: boolean | null;
  /** What the app looks the checkbox up by. */
  readonly taskText: string;
  /** Without a blank line inside, so that a nested list follows its text closely. */
  readonly tight: boolean;
  readonly children: readonly BlockNode[];
}

export type BlockNode =
  | { readonly kind: "paragraph"; readonly tokens: readonly InlineNode[] }
  | {
      readonly kind: "heading";
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly tokens: readonly InlineNode[];
    }
  | { readonly kind: "codeBlock"; readonly language: string; readonly code: string }
  | {
      readonly kind: "blockquote";
      readonly alert: AlertKind | null;
      readonly children: readonly BlockNode[];
    }
  | {
      readonly kind: "list";
      /** The first number of an ordered list. */
      readonly start: number | null;
      readonly items: readonly ListItemNode[];
    }
  | {
      readonly kind: "table";
      readonly align: readonly TableAlign[];
      /** The header row first. */
      readonly rows: ReadonlyArray<ReadonlyArray<readonly InlineNode[]>>;
    }
  | ImageNode
  | { readonly kind: "thematicBreak" };

/** A block of the document's top level, with what the view asks of the whole block. */
export interface MarkdownBlock {
  readonly node: BlockNode;
  readonly direction: "ltr" | "rtl";
  readonly links: readonly LinkNode[];
  readonly tasks: number;
}

export interface MarkdownParseOptions {
  /** Draws a single newline as a line break. */
  readonly hardSoftBreaks?: boolean;
  /** Matches in plain text become links whose URL is the matched text. */
  readonly textLink?: RegExp;
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkKeepWindowsProsePaths);
const markAlerts = remarkGithubAlerts();
const LINE_BREAK_TAG = /^<br\s*\/?>$/i;

function plainText(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "image") return "";
      return "text" in node ? node.text : plainText(node.children);
    })
    .join("");
}

export const inlineText = plainText;

/** Whether a link shows only text, so that a short label can stand for it. */
export function holdsOnlyText(nodes: readonly InlineNode[]): boolean {
  return nodes.every((node) => {
    if (node.kind === "image") return false;
    return "text" in node ? !node.text.includes("\n") : holdsOnlyText(node.children);
  });
}

function converter(root: Root, options: MarkdownParseOptions) {
  const definitions = new Map<string, Definition>();
  const collect = (node: Nodes) => {
    // The first definition of a name wins.
    if (node.type === "definition" && !definitions.has(node.identifier))
      definitions.set(node.identifier, node);
    if ("children" in node) node.children.forEach(collect);
  };
  collect(root);
  const textLink = options.textLink
    ? new RegExp(options.textLink.source, `${options.textLink.flags.replace(/[gy]/g, "")}g`)
    : undefined;

  const text = (value: string, insideLink: boolean): InlineNode[] => {
    const shown = options.hardSoftBreaks ? value : value.replace(/\n/g, " ");
    if (!textLink || insideLink) return shown ? [{ kind: "text", text: shown }] : [];
    const nodes: InlineNode[] = [];
    let end = 0;
    for (const match of shown.matchAll(textLink)) {
      const url = match[0];
      if (!url) continue;
      if (match.index > end) nodes.push({ kind: "text", text: shown.slice(end, match.index) });
      nodes.push({ kind: "link", url, recognized: true, children: [{ kind: "text", text: url }] });
      end = match.index + url.length;
    }
    if (end < shown.length) nodes.push({ kind: "text", text: shown.slice(end) });
    return nodes;
  };
  const link = (url: string, children: readonly InlineNode[]): InlineNode[] =>
    isAppLink(url) ? [{ kind: "link", url, recognized: false, children }] : [...children];
  const image = (url: string, alt: string | null | undefined, title: string | null | undefined) =>
    ({ kind: "image", url, altText: alt ?? "", title: title ?? "" }) as const;

  const phrase = (node: Nodes, insideLink = false): InlineNode[] => {
    const children = (inside = insideLink) =>
      "children" in node ? node.children.flatMap((child) => phrase(child, inside)) : [];
    switch (node.type) {
      case "text":
        return text(node.value, insideLink);
      case "inlineCode":
        return [{ kind: "code", text: node.value }];
      case "break":
        return [{ kind: "text", text: "\n" }];
      case "html":
        return [{ kind: "text", text: LINE_BREAK_TAG.test(node.value) ? "\n" : node.value }];
      case "strong":
        return [{ kind: "strong", children: children() }];
      case "emphasis":
        return [{ kind: "em", children: children() }];
      case "delete":
        return [{ kind: "strike", children: children() }];
      case "link":
        return link(node.url, children(true));
      case "linkReference": {
        const target = definitions.get(node.identifier);
        return target ? link(target.url, children(true)) : children();
      }
      case "image":
        return [image(node.url, node.alt, node.title)];
      case "imageReference": {
        const target = definitions.get(node.identifier);
        return target ? [image(target.url, node.alt, target.title)] : [];
      }
      case "footnoteReference":
        return [{ kind: "text", text: `[^${node.label ?? node.identifier}]` }];
      default:
        return children();
    }
  };

  const item = (node: ListItem): ListItemNode => {
    const children = node.children.flatMap(block);
    const first = children[0];
    const lead = first?.kind === "paragraph" ? plainText(first.tokens) : "";
    // remark needs text after the box, but the app counts an empty task as one too.
    const tight = !node.spread;
    const empty = node.checked == null ? /^\[([ xX])\]$/.exec(lead) : null;
    if (empty)
      return { checked: empty[1] !== " ", taskText: "", tight, children: children.slice(1) };
    const checked = node.checked ?? null;
    return { checked, taskText: checked === null ? "" : lead, tight, children };
  };

  const block = (node: Nodes): BlockNode[] => {
    switch (node.type) {
      case "paragraph": {
        const tokens = phrase(node);
        const only = tokens.length === 1 ? tokens[0]! : undefined;
        return only?.kind === "image" ? [only] : [{ kind: "paragraph", tokens }];
      }
      case "heading":
        return [{ kind: "heading", level: node.depth, tokens: phrase(node) }];
      case "code":
        return [{ kind: "codeBlock", language: node.lang ?? "", code: node.value }];
      case "blockquote": {
        const { dataAlert } =
          (node.data as { hProperties?: { dataAlert?: AlertKind } } | undefined)?.hProperties ?? {};
        return [
          {
            kind: "blockquote",
            alert: dataAlert ?? null,
            children: node.children.flatMap(block),
          },
        ];
      }
      case "list":
        return [
          {
            kind: "list",
            start: node.ordered ? (node.start ?? 1) : null,
            items: node.children.map(item),
          },
        ];
      case "table": {
        const columns = node.children[0]?.children.length ?? 0;
        return [
          {
            kind: "table",
            align: Array.from({ length: columns }, (_, column) => node.align?.[column] ?? null),
            rows: node.children.map((row) =>
              Array.from({ length: columns }, (_, column) => {
                const cell = row.children[column];
                return cell ? phrase(cell) : [];
              }),
            ),
          },
        ];
      }
      case "thematicBreak":
        return [{ kind: "thematicBreak" }];
      case "html":
        return [{ kind: "paragraph", tokens: phrase(node) }];
      case "footnoteDefinition":
        return [
          {
            kind: "paragraph",
            tokens: [
              { kind: "text", text: `[^${node.label ?? node.identifier}]: ` },
              ...node.children.flatMap((child) => phrase(child)),
            ],
          },
        ];
      default:
        return [];
    }
  };
  return block;
}

function describe(node: BlockNode): MarkdownBlock {
  const links: LinkNode[] = [];
  let tasks = 0;
  let text = "";
  const visitInline = (nodes: readonly InlineNode[]) => {
    for (const child of nodes) {
      if (child.kind === "link") links.push(child);
      if ("children" in child) visitInline(child.children);
      else if ("text" in child) text += child.text;
    }
  };
  const visit = (child: BlockNode) => {
    if ("tokens" in child) visitInline(child.tokens);
    else if (child.kind === "table") child.rows.forEach((row) => row.forEach(visitInline));
    else if (child.kind === "blockquote") child.children.forEach(visit);
    else if (child.kind === "list")
      for (const entry of child.items) {
        if (entry.checked !== null) tasks += 1;
        entry.children.forEach(visit);
      }
  };
  visit(node);
  // `nativeMarkdown` writes a direction mark where the first letter would mislead.
  const lead = /[\u200E\u200F]|\p{L}/u.exec(text)?.[0] ?? "";
  const rtl = lead === "\u200F" || (LETTER.test(lead) && RTL_LETTER.test(lead));
  return { node, direction: rtl ? "rtl" : "ltr", links, tasks };
}

function parseSource(source: string, options: MarkdownParseOptions): MarkdownBlock[] {
  const root = parser.parse(source);
  markAlerts(root, source);
  return root.children.flatMap(converter(root, options)).map(describe);
}

/** Compares plain data: objects, arrays, regular expressions and primitives. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (a instanceof RegExp || b instanceof RegExp) return String(a) === String(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every(
      (name) =>
        Object.hasOwn(b, name) &&
        sameData((a as Record<string, unknown>)[name], (b as Record<string, unknown>)[name]),
    )
  );
}

/**
 * Parses a message that grows at its end. A block that did not change is the same object as in the
 * call before, so its view does not render again. Only new pieces of text are parsed; text that
 * `splitMarkdownStreamBlocks` cannot cut (a link definition, say) is parsed whole each time.
 */
export function createMarkdownParser() {
  let shown: readonly MarkdownBlock[] = [];
  let pieces = new Map<string, readonly MarkdownBlock[]>();
  let options: MarkdownParseOptions = {};
  return (markdown: string, next: MarkdownParseOptions): readonly MarkdownBlock[] => {
    if (!sameData(options, next)) pieces = new Map();
    options = next;
    const split = splitMarkdownStreamBlocks(markdown);
    const sources = split ? [...split.finished, split.tail] : [markdown];
    const nextPieces = new Map<string, readonly MarkdownBlock[]>();
    const blocks: MarkdownBlock[] = [];
    for (const source of sources) {
      const parsed = (pieces.get(source) ?? parseSource(source, next)).map((block, index) => {
        const before = shown[blocks.length + index];
        return before && sameData(before, block) ? before : block;
      });
      nextPieces.set(source, parsed);
      blocks.push(...parsed);
    }
    pieces = nextPieces;
    const unchanged =
      blocks.length === shown.length && blocks.every((block, index) => block === shown[index]);
    if (!unchanged) shown = blocks;
    return shown;
  };
}
