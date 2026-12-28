import { highlights } from "../../native/highlights/Highlights.web";
import { codeToTokens } from "@pierre/highlights";
import { pierreDark, pierreLight } from "@pierre/highlights/themes";
import { describe, expect, it } from "vite-plus/test";
import { highlightCode, tokenizeCode } from "./highlights";

describe("web Highlights module", () => {
  it.each([-1, 256, 257])("rejects language %i before it can wrap to a byte", (language) => {
    expect(highlights.tokenize("const a = 1;", language)).toBeNull();
  });

  it("keeps UTF-16 records intact and recovers after an unsupported lexer traps", () => {
    const code = "한🎉\nb";
    const records = highlights.tokenize(code, 1);
    expect(records).not.toBeNull();
    const saved = records?.slice();
    expect(highlights.tokenize("a", 0)).toEqual([1, 0]);
    expect(highlights.tokenize("a", 255)).toBeNull();
    expect(records).toEqual(saved);
    expect(highlights.tokenize(code, 1)).toEqual(saved);
    expect(records?.at(-2)).toBe(code.length);
    expect(records?.filter((_, i) => i % 2 === 0 && records[i + 1] === 0xffffffff)).toEqual([4]);
  });
});

describe("highlightCode", () => {
  it("produces @pierre/highlights' own tokens and colors", () => {
    const code = [
      "/** 🎉 docs\r",
      " */",
      "export const greet = (name: string) => <b title={`hi ${name}`}>é</b>;",
      "const multi = `first",
      "second`; // done",
      "",
    ].join("\n");

    for (const [scheme, theme] of [
      ["light", pierreLight],
      ["dark", pierreDark],
    ] as const) {
      const expected = codeToTokens(code, { lang: "tsx", theme }).tokens.map((line) =>
        line.map((token) => ({
          content: token.content,
          color: token.color ?? null,
          fontStyle: token.fontStyle ?? null,
        })),
      );
      expect(highlightCode(code, "tsx", scheme)).toEqual(expected);
    }
  });
});

it("normalizes only requested lines from full-source records, including CRLF and a long comment opener", () => {
  const code = `const first = 1;\r\n${" ".repeat(1_001)}/*\r\ninside\r\n*/\r\nconst last = 2;`;
  const source = tokenizeCode(code, "typescript");
  expect(source.byteLength).toBeGreaterThan(0);
  for (let line = 0; line < 5; line++) {
    expect(source.highlightLine(line, "dark")).toEqual(
      highlightCode(code, "typescript", "dark")[line],
    );
  }
  expect(source.highlightLine(2, "dark")?.[0]?.color).toBe("#737373");
  expect(source.highlightLine(100, "dark")).toBeUndefined();
});

it("colours by the kinds of token that enriched-markdown knows, and leaves the rest to the code", () => {
  const colors = { keyword: "#1", string: "#2", number: "#3", function: "#4" };
  const line = highlightCode('const a = f("x", 1);', "typescript", "dark", colors)[0]!;
  const colorOf = (content: string) =>
    line.find((token) => token.content.trim() === content)?.color;
  expect(["const", "a", "f", '"x"', "1"].map(colorOf)).toEqual(["#1", null, "#4", "#2", "#3"]);
});
