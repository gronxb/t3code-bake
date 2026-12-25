import { describe, expect, it } from "vite-plus/test";

import { createMarkdownParser, inlineText, type BlockNode } from "./markdown-blocks";

const parse = (markdown: string, options = {}) =>
  createMarkdownParser()(markdown, options).map((block) => block.node);
const text = (value: string) => ({ kind: "text", text: value });
const paragraph = (value: string) => ({ kind: "paragraph", tokens: [text(value)] });

const REPLY = `# Plan

First *some* text with [a file](src/a.ts:12) and \`code\`.
It goes on.

- one
  - nested

  second paragraph
- [ ] task
- [x] done

> [!WARNING]
> Careful
>
> 1. first
> 2. second

\`\`\`\`md
\`\`\`ts
const a = 1;
\`\`\`
\`\`\`\`

| a | b |
| :- | -: |
| x\\|y | **z** |

![A chart](chart.png "Growth")

---

The end.`;

describe("createMarkdownParser", () => {
  it("keeps the blocks inside quotes, list items and tables", () => {
    const [heading, , list, quote, code, table, image, line] = parse(REPLY);
    expect(heading).toEqual({ kind: "heading", level: 1, tokens: [text("Plan")] });
    expect(list).toMatchObject({
      kind: "list",
      start: null,
      items: [
        {
          checked: null,
          children: [
            paragraph("one"),
            { kind: "list", items: [{ children: [paragraph("nested")] }] },
            paragraph("second paragraph"),
          ],
        },
        { checked: false, taskText: "task" },
        { checked: true, taskText: "done" },
      ],
    });
    expect(quote).toMatchObject({
      kind: "blockquote",
      alert: "warning",
      children: [paragraph("Careful"), { kind: "list", start: 1 }],
    });
    expect(code).toEqual({ kind: "codeBlock", language: "md", code: "```ts\nconst a = 1;\n```" });
    expect(table).toMatchObject({
      align: ["left", "right"],
      rows: [
        [[text("a")], [text("b")]],
        [[text("x|y")], [{ kind: "strong", children: [text("z")] }]],
      ],
    });
    expect(image).toEqual({
      kind: "image",
      url: "chart.png",
      altText: "A chart",
      title: "Growth",
    });
    expect(line).toEqual({ kind: "thematicBreak" });
  });

  it("shows a link that the app cannot open as its text", () => {
    expect(parse("[a](javascript:alert) [b](data:text/html,x) [c](vscode://x)")).toEqual([
      { kind: "paragraph", tokens: ["a", " ", "b", " ", "c"].map(text) },
    ]);
  });

  it("resolves references to definitions elsewhere in the text", () => {
    expect(parse("See [docs][r].\n\n[r]: https://example.com")).toMatchObject([
      { tokens: [text("See "), { kind: "link", url: "https://example.com" }, text(".")] },
    ]);
  });

  it("draws single newlines as spaces, or as breaks for user messages", () => {
    expect(parse("a\nb")).toEqual([paragraph("a b")]);
    expect(parse("a\nb", { hardSoftBreaks: true })).toEqual([paragraph("a\nb")]);
  });

  it("recognizes text links outside code and links", () => {
    const [node] = parse("Use $skill, `$skill` or [$skill](https://example.com)", {
      textLink: /\$skill/u,
    }) as [Extract<BlockNode, { kind: "paragraph" }>];
    expect(node.tokens.map((token) => token.kind)).toEqual([
      "text",
      "link",
      "text",
      "code",
      "text",
      "link",
    ]);
    expect(node.tokens[1]).toMatchObject({ url: "$skill", recognized: true });
    expect(inlineText(node.tokens)).toBe("Use $skill, $skill or $skill");
  });

  it("reads each block in the direction of its first letter", () => {
    const blocks = createMarkdownParser()("1. שלום\n\nHello\n\n\u200FAPI", {});
    expect(blocks.map((block) => block.direction)).toEqual(["rtl", "ltr", "rtl"]);
  });

  // The second text has a definition, so it cannot be cut into finished pieces.
  it.each([REPLY, `${REPLY}\n\nSee [r].\n\n[r]: https://example.com`])(
    "gives a growing text the blocks of the whole, and keeps the finished ones",
    (markdown) => {
      const grow = createMarkdownParser();
      let before = grow("", {});
      for (let end = 1; end <= markdown.length; end += 1) {
        const source = markdown.slice(0, end);
        const blocks = grow(source, {});
        expect(blocks).toEqual(createMarkdownParser()(source, {}));
        before.forEach((block, index) => {
          const same = JSON.stringify(blocks[index]) === JSON.stringify(block);
          expect(blocks[index] === block).toBe(same);
        });
        before = blocks;
      }
    },
  );
});
