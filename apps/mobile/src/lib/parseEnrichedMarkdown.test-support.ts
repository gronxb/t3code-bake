import {
  createMarkdownParser,
  type BlockNode,
  type ImageNode,
  type InlineNode,
} from "../platform/markdown-blocks";

export interface EnrichedMarkdownAstNode {
  type: string;
  content?: string;
  attributes?: Record<string, string>;
  children?: EnrichedMarkdownAstNode[];
}

// The app draws a soft break as a space. A space that a parse with `hardSoftBreaks` gives as a
// newline was one, so the tree can tell it from a written space.
const SOFT_BREAK = "\uE000";

function markSoftBreaks<Node>(drawn: Node, hard: Node): Node {
  if (typeof drawn === "string" && typeof hard === "string")
    return Array.from(drawn, (letter, index) =>
      letter === " " && hard[index] === "\n" ? SOFT_BREAK : letter,
    ).join("") as Node;
  if (typeof drawn !== "object" || drawn === null) return drawn;
  const entries = Object.entries(drawn).map(([name, value]) => [
    name,
    markSoftBreaks(value, (hard as Record<string, unknown>)[name]),
  ]);
  return (
    Array.isArray(drawn) ? entries.map(([, value]) => value) : Object.fromEntries(entries)
  ) as Node;
}

const BREAKS: Record<string, string> = { "\n": "LineBreak", [SOFT_BREAK]: "SoftBreak" };

const image = (node: ImageNode): EnrichedMarkdownAstNode => ({
  type: "Image",
  attributes: { url: node.url },
  children: [{ type: "Text", content: node.altText }],
});

function phrase(node: InlineNode): EnrichedMarkdownAstNode[] {
  switch (node.kind) {
    case "text":
      return node.text
        .split(/([\n\uE000])/)
        .filter((part) => part !== "")
        .map((part) => (BREAKS[part] ? { type: BREAKS[part] } : { type: "Text", content: part }));
    case "code":
      return [{ type: "Code", children: [{ type: "Text", content: node.text }] }];
    case "link":
      return [
        { type: "Link", attributes: { url: node.url }, children: node.children.flatMap(phrase) },
      ];
    case "image":
      return [image(node)];
    case "strong":
      return [{ type: "Strong", children: node.children.flatMap(phrase) }];
    case "em":
      return [{ type: "Emphasis", children: node.children.flatMap(phrase) }];
    case "strike":
      return [{ type: "Strikethrough", children: node.children.flatMap(phrase) }];
  }
}

function block(node: BlockNode): EnrichedMarkdownAstNode {
  switch (node.kind) {
    case "paragraph":
      return { type: "Paragraph", children: node.tokens.flatMap(phrase) };
    case "image":
      return { type: "Paragraph", children: [image(node)] };
    case "heading":
      return { type: "Heading", children: node.tokens.flatMap(phrase) };
    case "codeBlock":
      return { type: "CodeBlock", children: [{ type: "Text", content: node.code }] };
    case "blockquote":
      return { type: "Blockquote", children: node.children.map(block) };
    case "list":
      return {
        type: node.start === null ? "UnorderedList" : "OrderedList",
        children: node.items.map((item) => ({
          type: "ListItem",
          children: item.children.map(block),
        })),
      };
    case "table":
      return {
        type: "Table",
        children: node.rows.map((row) => ({
          type: "TableRow",
          children: row.map((cell) => ({ type: "TableCell", children: cell.flatMap(phrase) })),
        })),
      };
    case "thematicBreak":
      return { type: "ThematicBreak" };
  }
}

/** What the app draws for `markdown`, by the names that the tests of the prepared text use. */
export async function parseEnrichedMarkdown(markdown: string): Promise<EnrichedMarkdownAstNode> {
  const blocks = (hardSoftBreaks: boolean) =>
    createMarkdownParser()(markdown, { hardSoftBreaks }).map((parsed) => parsed.node);
  return {
    type: "Document",
    children: markSoftBreaks(blocks(false), blocks(true)).map(block),
  };
}
