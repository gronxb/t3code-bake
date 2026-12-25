import type { ListScrollEvent } from "@bake-native/react";
import { act, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const HEADER = 60;
const VIEW = 500;

/** A host whose list keeps its offset when rows arrive under its first row, as BakeNative's does. */
const host = vi.hoisted(() => ({
  scroll: 0,
  rows: [] as ReadonlyArray<any>,
  heights: {} as Record<string, number>,
  onScroll: (_event: any) => {},
}));
const heightOf = (row: any): number =>
  row.kind === "header" ? HEADER : (host.heights[row.item] ?? 150);
const topOf = (index: number) =>
  host.rows.slice(0, index).reduce((sum, row) => sum + heightOf(row), 0);
const scrollTo = (offset: number) => {
  const contentHeight = topOf(host.rows.length);
  host.scroll = Math.max(0, Math.min(offset, contentHeight - VIEW));
  const event: ListScrollEvent = {
    scrollOffset: host.scroll,
    contentHeight,
    viewportHeight: VIEW,
    isAtEnd: contentHeight - VIEW - host.scroll <= 1,
  };
  host.onScroll(event);
};
const screenTop = (item: string) =>
  topOf(host.rows.findIndex((row) => row.item === item)) - host.scroll;

vi.mock("@bake-native/react", async (original) => ({
  ...(await original<object>()),
  List(props: { data: any[]; renderItem: any; onScroll: any; ref: Ref<unknown> }) {
    useImperativeHandle(props.ref, () => ({
      scrollToIndex: ({ index }: { index: number }) => scrollTo(topOf(index)),
      scrollToOffset: ({ offset }: { offset: number }) => scrollTo(offset),
    }));
    useLayoutEffect(() => {
      host.rows = props.data;
      host.onScroll = props.onScroll;
    });
    return props.data.map((item) => (
      <div key={item.kind + item.item}>{props.renderItem({ item })}</div>
    ));
  },
}));
/** A view that says its height once: a row's or the header's from the host, else the list's. */
vi.mock("./views", async (original) => ({
  ...(await original<object>()),
  View({ children, onLayout }: { children: ReactNode; onLayout?: (event: any) => void }) {
    const node = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      const text = node.current!.textContent ?? "";
      const height = node.current!.querySelector("div")
        ? VIEW
        : text === "header"
          ? HEADER
          : (host.heights[text] ?? 150);
      onLayout?.({ nativeEvent: { layout: { height } } });
    }, []);
    return <div ref={node}>{children}</div>;
  },
}));

import { LegendList } from "./list";

let root: Root;
const show = (data: string[], keep: unknown) =>
  act(() =>
    root.render(
      <LegendList
        data={data}
        keyExtractor={(item) => item}
        renderItem={({ item }) => item}
        ListHeaderComponent={() => "header"}
        maintainVisibleContentPosition={keep}
      />,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(host, { scroll: 0, rows: [], heights: { a: 90 } });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

describe("maintainVisibleContentPosition", () => {
  const loaded = ["a", "b", "c", "d", "e", "f"];

  it("keeps the first row where it was when rows arrive between it and the header", () => {
    show(loaded, true);
    expect(screenTop("a")).toBe(60);
    show(["x", "y", "z", ...loaded], true);
    expect(screenTop("a")).toBe(60);
  });

  it("does so when the header is half off the screen", () => {
    show(loaded, true);
    act(() => scrollTo(35));
    show(["x", "y", ...loaded], true);
    expect(screenTop("a")).toBe(25);
  });

  it("does so when the content ends before the row can reach the top of the view", () => {
    show(["a", "b"], true);
    show(["x", "y", "z", "a", "b"], true);
    // The content is not long enough to keep 60: the host stops at the end.
    expect(host.scroll).toBe(topOf(host.rows.length) - VIEW);
    host.heights = { a: 90, b: 380 };
    show([], true);
    show(["a", "b"], true);
    act(() => scrollTo(0));
    show(["x", "y", "z", "a", "b"], true);
    expect(screenTop("a")).toBe(60);
  });

  it("leaves the offset alone without the prop, or when it is about sizes only", () => {
    for (const keep of [false, undefined, { data: false, size: true }]) {
      show(loaded, keep);
      show(["x", "y", ...loaded], keep);
      expect(host.scroll).toBe(0);
    }
  });

  it("asks the caller which rows may keep their place", () => {
    const asked = vi.fn(() => false);
    show(loaded, { data: true, shouldRestorePosition: asked });
    show(["x", ...loaded], { data: true, shouldRestorePosition: asked });
    expect(asked).toHaveBeenCalled();
    expect(host.scroll).toBe(0);
  });
});
