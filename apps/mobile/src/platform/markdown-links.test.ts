import { describe, expect, it } from "vite-plus/test";

import { createLinkLooks, isAppLink } from "./markdown-links";

describe("isAppLink", () => {
  it.each([
    "https://example.com/a",
    "mailto:a@example.com",
    "t3-thread://v1/abc",
    "t3-citation:abc",
    "file:///tmp/a.txt",
    "/work/a.ts:12:3",
    "src/a.ts:12",
    "a.ts:12-14",
    "./a b.md#title",
    "#title",
    "C:\\work\\a.ts",
    "D:/work/a.ts",
    "docs/a:b.md",
  ])("opens %s", (url) => expect(isAppLink(url)).toBe(true));

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,x",
    "vbscript:x",
    "unknown:thing",
    "d:alert(1)",
    "",
  ])("leaves %j as text", (url) => expect(isAppLink(url)).toBe(false));
});

describe("createLinkLooks", () => {
  it("takes the longest matching pattern and keeps the plain style for other links", () => {
    const lookOf = createLinkLooks(
      {
        link: { color: "blue", underline: true },
        linkVariants: {
          "^t3-": { color: "red" },
          "^t3-thread:": { color: "green", underline: false, pill: { borderRadius: 6 } },
        },
      },
      { "t3-thread:a": { label: "A thread" } },
    );
    expect(lookOf("t3-thread:a")).toMatchObject({
      color: "green",
      underline: false,
      label: "A thread",
      pill: { borderRadius: 6 },
    });
    expect(lookOf("t3-context:a")).toMatchObject({ color: "red", underline: true });
    expect(lookOf("https://example.com")).toEqual({ color: "blue", underline: true });
  });
});
