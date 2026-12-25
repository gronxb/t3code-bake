import { describe, expect, it } from "vite-plus/test";

import { inlineStyles, parseSvg } from "./svg-tree";

describe("parseSvg", () => {
  it("reads elements, attributes and text", () => {
    const root = parseSvg(
      `<?xml version="1.0"?><!-- a > b --><svg xmlns="x" viewBox="0 0 4 4"><path stroke-width="2" d='M0 0' style="fill:red; stroke-width: 3"/><text>a &amp; b</text></svg>`,
    );
    expect(root).toEqual({
      tag: "svg",
      props: { viewBox: "0 0 4 4" },
      children: [
        {
          tag: "path",
          props: { strokeWidth: "2", d: "M0 0", style: { fill: "red", strokeWidth: "3" } },
          children: [],
        },
        { tag: "text", props: {}, children: ["a & b"] },
      ],
    });
  });

  it("keeps a > inside an attribute and drops scripts and handlers", () => {
    const root = parseSvg(`<svg aria-label="a > b" onload="x()"><script>evil()</script><g/></svg>`);
    expect(root?.props).toEqual({ ariaLabel: "a > b" });
    expect(root?.children).toEqual([{ tag: "g", props: {}, children: [] }]);
  });

  it("refuses text that is cut off", () => {
    expect(() => parseSvg("<svg><g></svg>")).toThrow();
    expect(() => parseSvg('<svg a="')).toThrow();
    expect(parseSvg("no drawing")).toBeNull();
  });
});

describe("inlineStyles", () => {
  it("lets the stronger rule win, and the style attribute over both", () => {
    const root = inlineStyles(
      parseSvg(
        `<svg><style>.a{fill:red} path{fill:blue;stroke:black} @media (x){.a{fill:pink}} g .a{fill:lime}</style><path class="a" style="stroke:white"/></svg>`,
      )!,
    );
    expect(root.children).toHaveLength(1);
    expect(root.children[0]).toMatchObject({ props: { fill: "red", stroke: "white" } });
  });
});
