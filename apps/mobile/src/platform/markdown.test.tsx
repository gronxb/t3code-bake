import { View } from "@bake-native/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { EnrichedMarkdownText, type EnrichedMarkdownTextProps } from "./markdown";
import { inlineText } from "./markdown-blocks";

const drawn = vi.hoisted(() => [] as string[]);
vi.mock("./markdown-text", async (importOriginal) => {
  const original = await importOriginal<typeof import("./markdown-text")>();
  return {
    ...original,
    renderInline: (...args: Parameters<typeof original.renderInline>) => {
      drawn.push(inlineText(args[0]));
      return original.renderInline(...args);
    },
  };
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  drawn.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const code = vi.fn(() => undefined);
/** As the app renders on each tick: new handlers, flags and styles with the same content. */
function draw(markdown: string, props: Partial<EnrichedMarkdownTextProps> = {}) {
  drawn.length = 0;
  code.mockClear();
  act(() =>
    root.render(
      <EnrichedMarkdownText
        markdown={markdown}
        markdownStyle={{ paragraph: { fontSize: 16, marginBottom: 8 }, link: { color: "blue" } }}
        md4cFlags={{ hardSoftBreaks: false }}
        renderers={{ code }}
        onLinkPress={() => {}}
        onImagePress={() => {}}
        {...props}
      />,
    ),
  );
}
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const press = (element: HTMLElement) => act(() => element.click());

describe("EnrichedMarkdownText", () => {
  it("draws only the growing block of a streamed text", () => {
    const finished = "# Title\n\nOne [link](https://example.com)\n\n- item\n\n```ts\na\n```\n\n";
    draw(`${finished}Gro`);
    expect(drawn).toEqual(["Title", "One link", "item", "Gro"]);
    expect(code).toHaveBeenCalledTimes(1);

    const growing = "Growing-text";
    for (let end = 4; end <= growing.length; end += 1) {
      draw(finished + growing.slice(0, end));
      expect(drawn).toEqual([growing.slice(0, end)]);
      expect(code).not.toHaveBeenCalled();
    }
    // The block that was growing is finished now, and stays as it is.
    draw(`${finished}${growing}\n\nNext`);
    expect(drawn).toEqual(["Next"]);
  });

  it("draws only the block whose link becomes a pill", () => {
    const markdown = "[a](t3-thread:a)\n\n[b](t3-thread:b)";
    const style = { paragraph: { fontSize: 16 } };
    draw(markdown, { markdownStyle: style });
    draw(markdown, {
      markdownStyle: { ...style, linkVariants: { "^t3-thread:b$": { pill: true } } },
      linkPillContent: { "t3-thread:b": { label: "Other thread" } },
    });
    expect(drawn).toEqual(["b"]);
    expect(host.textContent).toBe("aOther thread");

    const onLinkPress = vi.fn();
    draw(markdown, {
      markdownStyle: { ...style, linkVariants: { "^t3-thread:b$": { pill: true } } },
      linkPillContent: { "t3-thread:b": { label: "Other thread" } },
      onLinkPress,
    });
    press(find(".inline-block"));
    expect(onLinkPress).toHaveBeenCalledWith({ url: "t3-thread:b" });
  });

  it("reports written links once and hands presses to the newest handler", () => {
    const onLinksChange = vi.fn();
    draw("[a](src/a.ts) and [b](javascript:x)", { onLinksChange });
    const onLinkPress = vi.fn();
    draw("[a](src/a.ts) and [b](javascript:x) more", { onLinksChange, onLinkPress });
    expect(onLinksChange.mock.calls).toEqual([[[{ url: "src/a.ts" }]]]);
    expect(host.querySelectorAll('[role="link"]')).toHaveLength(1);
    press(find('[role="link"]'));
    expect(onLinkPress).toHaveBeenCalledWith({ url: "src/a.ts" });
  });

  it("opens the menu of a held link in place of the link", () => {
    vi.useFakeTimers();
    const onLinkPress = vi.fn();
    const onLinkLongPress = vi.fn();
    draw("[a](https://example.com)", { onLinkPress, onLinkLongPress });
    const link = find('[role="link"]');
    act(() => {
      link.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      vi.advanceTimersByTime(500);
      link.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    });
    vi.useRealTimers();
    press(link);
    expect(onLinkLongPress).toHaveBeenCalledWith({ url: "https://example.com" });
    expect(onLinkPress).not.toHaveBeenCalled();
    press(link);
    expect(onLinkPress).toHaveBeenCalledTimes(1);
  });

  it("ticks a box at once, counts it in the document, and follows the text after that", () => {
    const onTaskListItemPress = vi.fn();
    const props = { enableTaskListItemToggle: true, onTaskListItemPress };
    const box = () => host.querySelectorAll<HTMLElement>('[role="checkbox"]')[2]!;
    draw("- [ ] a\n  - [x] b\n\nText\n\n- [ ] c", props);
    press(box());
    expect(onTaskListItemPress).toHaveBeenCalledWith({ index: 2, checked: true, text: "c" });
    expect(box().getAttribute("aria-checked")).toBe("true");
    draw("- [ ] a\n  - [x] b\n\nText\n\n- [x] c", props);
    expect(box().getAttribute("aria-checked")).toBe("true");
    draw("- [ ] a\n  - [x] b\n\nText\n\n- [ ] c", props);
    expect(box().getAttribute("aria-checked")).toBe("false");
  });

  it("scrolls a table sideways and shows a renderer's image", () => {
    draw("| a | b |\n| - | - |\n| c | d |\n\n![Chart](a.png)", {
      renderers: { image: (image) => <View testID="own">{image.altText}</View> },
    });
    expect(find('[role="table"]').textContent).toBe("abcd");
    expect(host.textContent).toContain("Chart");
  });

  it("opens an image only when the app may open its URL", () => {
    const onImagePress = vi.fn();
    draw("![one](a.png)\n\n![two](javascript:x)\n\nand ![three](javascript:x)", { onImagePress });
    host.querySelectorAll<HTMLElement>("*").forEach((element) => {
      if (element.childElementCount === 0) press(element);
    });
    expect(onImagePress.mock.calls).toEqual([[{ url: "a.png" }]]);
  });

  it("keeps the paragraphs of a list close, also with empty lines between its items", () => {
    const list = { fontSize: 16, lineHeight: 24 };
    draw("- one\n\n  more\n\n- two", {
      markdownStyle: { paragraph: { marginTop: 3, marginBottom: 8 }, list },
    });
    const items = [...host.querySelectorAll<HTMLElement>('[role="listitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(["onemore", "two"]);
    for (const view of items[0]!.querySelectorAll<HTMLElement>("*"))
      expect(Number.parseFloat(view.style.marginTop || "0")).toBe(0);
  });

  it("ends all numbers of a list in one line", () => {
    draw("99. a\n100. b", { markdownStyle: { list: { fontSize: 10 } } });
    const widths = [...host.querySelectorAll<HTMLElement>('[role="listitem"]')].map((item) =>
      Number.parseFloat((item.firstElementChild as HTMLElement).style.minWidth),
    );
    expect(widths[0]).toBeGreaterThan(15);
    expect(widths[1]).toBe(widths[0]);
  });

  it("draws an alert with its icon and without the background of a quote", () => {
    const style = { blockquote: { fontSize: 16, backgroundColor: "rgb(1, 2, 3)" } };
    draw("> [!TIP]\n> Text", { markdownStyle: style });
    expect(host.textContent).toBe("TipText");
    expect(host.querySelectorAll("svg path")).toHaveLength(1);
    expect(host.innerHTML).not.toContain("rgb(1, 2, 3)");
    draw("> Text", { markdownStyle: style });
    expect(host.innerHTML).toContain("rgb(1, 2, 3)");
  });
});
