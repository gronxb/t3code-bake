import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { GestureHandlerRootView } from "./gestures";
import { LegendList } from "./list";
import { KeyboardAvoidingView, KeyboardStickyView } from "./keyboard";
import { SafeAreaView } from "./safe-area";
import { ScrollViewMarker } from "./screens";
import { Pressable, ScrollView, Text, TextInput, View } from "./views";

const render = (page: React.ReactNode) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = document.body.appendChild(document.createElement("div"));
  act(() => createRoot(root).render(page));
  return (name: string) =>
    root.querySelector<HTMLElement>(`[data-testid="${name}"], [id="${name}"]`)!;
};

it.each([0, 64])("starts the first list drag at the existing scroll offset %i", (initial) => {
  const events: string[] = [];
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom has neither layout observation nor a font loading event target.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
  if (!document.fonts)
    Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  try {
    act(() =>
      root.render(
        <LegendList
          data={["a", "b"]}
          renderScrollComponent={ScrollView}
          renderItem={({ item }) => <Text>{item}</Text>}
          onScrollBeginDrag={({ nativeEvent }) =>
            events.push("begin " + nativeEvent.contentOffset.y)
          }
          onScroll={({ nativeEvent }) => events.push("scroll " + nativeEvent.contentOffset.y)}
          onScrollEndDrag={({ nativeEvent }) => events.push("end " + nativeEvent.contentOffset.y)}
        />,
      ),
    );
    const list = parent.querySelector('[role="list"]')!;
    const point = (type: string, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientY });
      Object.assign(event, { pointerId: 1, pointerType: "touch" });
      act(() => void list.dispatchEvent(event));
    };
    list.scrollTop = initial;
    point("pointerdown", 100);
    point("pointermove", 90);
    list.scrollTop = initial + 7;
    act(() => void list.dispatchEvent(new Event("scroll")));
    point("pointerup", 90);
    expect(events).toEqual(["begin " + initial, "scroll " + (initial + 7), "end " + (initial + 7)]);
    events.length = 0;
    const touch = (type: string, clientY: number) => {
      const event = new Event(type, { bubbles: true });
      Object.assign(event, { changedTouches: [{ identifier: 4, clientX: 0, clientY }] });
      act(() => void list.dispatchEvent(event));
    };
    // A prepend or sticky follow can scroll under a resting finger.
    point("pointerdown", 100);
    touch("touchstart", 100);
    point("pointermove", 97);
    list.scrollTop = initial + 107;
    act(() => void list.dispatchEvent(new Event("scroll")));
    expect(events).toEqual(["scroll " + (initial + 107)]);
    point("pointercancel", 97);
    touch("touchmove", 110);
    list.scrollTop = initial + 106;
    act(() => void list.dispatchEvent(new Event("scroll")));
    touch("touchend", 110);
    expect(events.slice(1)).toEqual([
      "begin " + (initial + 107),
      "scroll " + (initial + 106),
      "end " + (initial + 106),
    ]);
  } finally {
    act(() => root.unmount());
    parent.remove();
    if (fonts) Object.defineProperty(document, "fonts", fonts);
    else Reflect.deleteProperty(document, "fonts");
    vi.unstubAllGlobals();
  }
});

it.each(["mouse", "pen"])("accepts a touch drag after %s release outside the scroller", (kind) => {
  const calls: string[] = [];
  const at = render(
    <ScrollView
      testID="scroller"
      onScrollBeginDrag={() => calls.push("begin")}
      onScrollEndDrag={() => calls.push("end")}
    >
      <View testID="item" />
    </ScrollView>,
  );
  const box = at("scroller");
  const point = (type: string, pointerType: string, clientY: number, node = at("item")) => {
    const event = new MouseEvent(type, { bubbles: true, clientY });
    Object.assign(event, { pointerType, pointerId: pointerType === "touch" ? 8 : 7 });
    act(() => void node.dispatchEvent(event));
  };
  const scroll = (offset: number) => {
    box.scrollTop = offset;
    act(() => void box.dispatchEvent(new Event("scroll")));
  };
  point("pointerdown", kind, 100);
  point("pointermove", kind, 80);
  point("pointerup", kind, 80, document.body);
  scroll(10);
  expect(calls).toEqual([]);
  point("pointerdown", "touch", 100);
  point("pointermove", "touch", 80);
  scroll(30);
  point("pointerup", "touch", 80);
  expect(calls).toEqual(["begin", "end"]);
});

it.each(["touchend", "touchcancel"])(
  "follows a browser pan past pointercancel until %s",
  (finish) => {
    const calls: string[] = [];
    const at = render(
      <ScrollView
        testID="touch-list"
        onScrollBeginDrag={() => calls.push("begin")}
        onScrollEndDrag={() => calls.push("end")}
      >
        <View testID="touch-row" />
      </ScrollView>,
    );
    const row = at("touch-row");
    const box = at("touch-list");
    const point = (type: string, y: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientY: y });
      Object.assign(event, { pointerId: 8, pointerType: "touch" });
      act(() => void row.dispatchEvent(event));
    };
    const touch = (type: string, identifier: number, y: number) => {
      const event = new Event(type, { bubbles: true });
      Object.assign(event, { changedTouches: [{ identifier, clientX: 0, clientY: y }] });
      act(() => void row.dispatchEvent(event));
    };
    point("pointerdown", 100);
    touch("touchstart", 4, 100);
    point("pointermove", 90);
    point("pointercancel", 0);
    touch("touchmove", 4, 70);
    box.scrollTop = 25;
    act(() => void box.dispatchEvent(new Event("scroll")));
    touch("touchend", 5, 60);
    expect(calls).toEqual(["begin"]);
    touch(finish, 4, 60);
    box.scrollTop = 40;
    act(() => void box.dispatchEvent(new Event("scroll")));
    expect(calls).toEqual(["begin", "end"]);
  },
);

it.each(["first", "scrollTo", "scrollToEnd", "replace listener", "restore during drag"] as const)(
  "distinguishes the reader from an app scroll (%s)",
  (scenario) => {
    const ref = createRef<React.ComponentRef<typeof ScrollView>>();
    const calls: string[] = [];
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const show = (listener: string) =>
      act(() =>
        root.render(
          <ScrollView
            ref={ref}
            onScrollBeginDrag={(e) => calls.push("begin " + e.nativeEvent.contentOffset.y)}
            onScrollEndDrag={() => calls.push(listener)}
          >
            <View testID="message" />
          </ScrollView>,
        ),
      );
    show("original");
    const box = ref.current!.getScrollableNode() as HTMLElement;
    const point = (type: string, clientY: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientY });
      Object.assign(e, { pointerType: "touch", pointerId: 1 });
      act(() => void box.querySelector('[data-testid="message"]')!.dispatchEvent(e));
    };
    const scroll = (offset: number) => {
      box.scrollTop = offset;
      act(() => void box.dispatchEvent(new Event("scroll")));
    };
    if (scenario !== "first") scroll(0);
    point("pointerdown", 100);
    point("pointermove", 80);
    if (scenario === "scrollTo") ref.current!.scrollTo({ y: 20 });
    if (scenario === "scrollToEnd") ref.current!.scrollToEnd();
    scroll(20);
    if (scenario === "restore during drag") {
      ref.current!.scrollTo({ y: 120, animated: false });
      scroll(120);
      expect(calls).toEqual(["begin 0"]);
      point("pointermove", 70);
      scroll(130);
    }
    if (scenario === "replace listener") show("latest");
    point("pointerup", 80);
    act(() => root.unmount());
    expect(calls).toEqual(
      scenario.startsWith("scroll")
        ? []
        : ["begin 0", scenario === "replace listener" ? "latest" : "original"],
    );
  },
);

it.each([
  ["pointerup", false],
  ["pointercancel", false],
  ["pointerup", true],
] as const)(
  "ends a drag on %s (horizontal %s) and ignores automatic scrolls",
  (finish, horizontal) => {
    const calls: string[] = [];
    const at = render(
      <ScrollView
        testID="history"
        horizontal={horizontal}
        onScrollBeginDrag={() => calls.push("begin")}
        onScrollEndDrag={() => calls.push("end")}
        onScroll={({ nativeEvent }) =>
          calls.push(String(nativeEvent.contentOffset[horizontal ? "x" : "y"]))
        }
      >
        <View testID="row" />
      </ScrollView>,
    );
    const scroll = (y: number) => {
      at("history")[horizontal ? "scrollLeft" : "scrollTop"] = y;
      act(() => void at("history").dispatchEvent(new Event("scroll")));
    };
    const point = (type: string, clientY: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        ...(horizontal ? { clientX: clientY } : { clientY }),
      });
      Object.assign(event, { pointerId: 1, pointerType: "touch" });
      act(() => void at("row").dispatchEvent(event));
    };
    scroll(80);
    point("pointerdown", 10);
    point("pointermove", 30);
    scroll(60);
    point(finish, 30);
    scroll(40);
    expect(calls).toEqual(["80", "begin", "60", "end", "40"]);
  },
);

it("gives `pointerEvents` to the host as a style, over the style of the caller", () => {
  const at = render(
    <>
      <View testID="view" pointerEvents="none" style={{ pointerEvents: "auto", opacity: 0.5 }} />
      <Text testID="text" pointerEvents="none" />
      <Pressable testID="press" pointerEvents="none" style={() => ({ opacity: 0.5 })} />
      <ScrollView testID="scroll" pointerEvents="none" style={{ opacity: 0.5 }} />
      <TextInput testID="field" pointerEvents="none" style={{ opacity: 0.5 }} />
      <View testID="open" pointerEvents="auto" />
    </>,
  );
  for (const name of ["view", "text", "press", "scroll", "field"])
    expect([name, at(name).style.pointerEvents]).toEqual([name, "none"]);
  for (const name of ["view", "press", "scroll", "field"])
    expect([name, at(name).style.opacity]).toEqual([name, "0.5"]);
  expect(at("open").style.pointerEvents).toBe("auto");
});

it("marks a view that only its children take presses for, and adds nothing without the prop", () => {
  const at = render(
    <>
      <View testID="through" pointerEvents="box-none" />
      <View testID="plain" />
    </>,
  );
  expect(at("through").classList.contains("box-none")).toBe(true);
  expect(at("through").style.pointerEvents).toBe("");
  expect(at("plain").style.pointerEvents).toBe("");
});

it("gives a press to the inner of two press views only, and through a disabled one", () => {
  const heard: string[] = [];
  const at = render(
    <Pressable onPress={() => heard.push("outer")}>
      <Pressable testID="inner" onPress={() => heard.push("inner")} />
      <Pressable testID="held" onLongPress={() => {}} onPress={() => heard.push("held")} />
      <Pressable testID="silent" />
      <Pressable testID="off" disabled onPress={() => heard.push("off")}>
        <View testID="off-content" />
      </Pressable>
      <View testID="plain" />
    </Pressable>,
  );
  const press = (name: string) => {
    heard.length = 0;
    act(() => at(name).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return [...heard];
  };
  expect(press("inner")).toEqual(["inner"]);
  expect(press("held")).toEqual(["held"]);
  expect(press("silent")).toEqual([]);
  expect(press("off-content")).toEqual(["outer"]);
  expect(press("plain")).toEqual(["outer"]);
});

it("gives every view around a page's content the start values of a box", () => {
  // Without them such a view grows with a list inside it, and the page scrolls in place of the list.
  const at = render(
    <>
      <ScrollViewMarker testID="marker" className="flex-1" />
      <GestureHandlerRootView testID="gestures" />
      <KeyboardAvoidingView testID="avoiding" />
      <KeyboardStickyView testID="sticky" className="box-none" />
      <SafeAreaView testID="safe" />
    </>,
  );
  for (const name of ["marker", "gestures", "avoiding", "sticky", "safe"])
    expect([name, at(name).classList.contains("box")]).toEqual([name, true]);
  expect(at("marker").classList.contains("flex-1")).toBe(true);
});

it("cuts a text of one line after a letter, and one of two lines by the line clamp", () => {
  const at = render(
    <>
      <Text testID="one" numberOfLines={1} />
      <Text testID="two" numberOfLines={2} />
    </>,
  );
  const clamp = (name: string) => at(name).style.getPropertyValue("-webkit-line-clamp");
  expect([at("one").className, clamp("one")]).toEqual([expect.stringContaining("one-line"), ""]);
  expect([at("two").classList.contains("one-line"), clamp("two")]).toEqual([false, "2"]);
});

it("keeps a live touch drag working after a programmatic scrollTo before the drag becomes active", () => {
  const ref = createRef<React.ComponentRef<typeof ScrollView>>();
  const calls: string[] = [];
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    act(() =>
      root.render(
        <ScrollView
          ref={ref}
          onScrollBeginDrag={(e) => calls.push("begin " + e.nativeEvent.contentOffset.y)}
          onScrollEndDrag={(e) => calls.push("end " + e.nativeEvent.contentOffset.y)}
        >
          <View testID="row" />
        </ScrollView>,
      ),
    );
    const box = ref.current!.getScrollableNode() as HTMLElement;
    const row = box.querySelector('[data-testid="row"]')!;
    const point = (type: string, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientY });
      Object.assign(event, { pointerType: "touch", pointerId: 21 });
      act(() => void row.dispatchEvent(event));
    };
    const touch = (type: string, clientY: number) => {
      const event = new Event(type, { bubbles: true });
      Object.assign(event, {
        changedTouches: [{ identifier: 9, clientX: 0, clientY, target: row }],
      });
      act(() => void row.dispatchEvent(event));
    };
    const scroll = (offset: number) => {
      box.scrollTop = offset;
      act(() => void box.dispatchEvent(new Event("scroll")));
    };
    scroll(50);
    point("pointerdown", 200);
    touch("touchstart", 200);
    point("pointermove", 197);
    ref.current!.scrollTo({ y: 250, animated: false });
    scroll(250);
    expect(calls).toEqual([]);
    // Same finger continues dragging without lifting.
    point("pointermove", 180);
    point("pointercancel", 180);
    touch("touchmove", 140);
    scroll(290);
    touch("touchend", 140);
    expect(calls).toEqual(["begin 250", "end 290"]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("ignores smooth scroll frames under a resting pen and accepts the next drag", () => {
  const ref = createRef<React.ComponentRef<typeof ScrollView>>();
  const events: string[] = [];
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    act(() =>
      root.render(
        <ScrollView
          ref={ref}
          onScrollBeginDrag={(e) => events.push("begin " + e.nativeEvent.contentOffset.y)}
          onScrollEndDrag={(e) => events.push("end " + e.nativeEvent.contentOffset.y)}
        >
          <View testID="smooth-target" />
        </ScrollView>,
      ),
    );
    const box = ref.current!.getScrollableNode() as HTMLElement;
    Object.defineProperties(box, { scrollHeight: { value: 1400 }, clientHeight: { value: 400 } });
    const row = box.querySelector('[data-testid="smooth-target"]')!;
    const pen = (type: string, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientY });
      Object.assign(event, { pointerType: "pen", pointerId: 31 });
      act(() => void row.dispatchEvent(event));
    };
    const scroll = (offset: number) => {
      box.scrollTop = offset;
      act(() => void box.dispatchEvent(new Event("scroll")));
    };
    // The browser starts changing scrollTop only after scrollTo returns.
    box.scrollTo = () => {};
    scroll(100);
    pen("pointerdown", 200);
    ref.current!.scrollTo({ y: 500, animated: true });
    pen("pointermove", 197);
    for (const offset of [103, 129, 258, 430, 498, 500]) scroll(offset);
    expect(events).toEqual([]);
    pen("pointermove", 157);
    scroll(540);
    pen("pointerup", 157);
    expect(events).toEqual(["begin 500", "end 540"]);
    events.length = 0;
    ref.current!.scrollTo({ y: 900, animated: true });
    scroll(560);
    pen("pointerdown", 200);
    pen("pointermove", 196);
    for (const offset of [564, 601, 730, 900]) scroll(offset);
    pen("pointerup", 196);
    expect(events).toEqual([]);
  } finally {
    act(() => root.unmount());
    parent.remove();
    vi.unstubAllGlobals();
  }
});

it("ignores programmatic scrolls under a resting pen while allowing a real pen drag", () => {
  const ref = createRef<React.ComponentRef<typeof ScrollView>>();
  const calls: string[] = [];
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    act(() =>
      root.render(
        <ScrollView
          ref={ref}
          onScrollBeginDrag={(e) => calls.push("begin " + e.nativeEvent.contentOffset.y)}
          onScrollEndDrag={(e) => calls.push("end " + e.nativeEvent.contentOffset.y)}
        >
          <View testID="pen-row" />
        </ScrollView>,
      ),
    );
    const box = ref.current!.getScrollableNode() as HTMLElement;
    const row = box.querySelector('[data-testid="pen-row"]')!;
    const pen = (type: string, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientY });
      Object.assign(event, { pointerType: "pen", pointerId: 31 });
      act(() => void row.dispatchEvent(event));
    };
    const scroll = (offset: number) => {
      box.scrollTop = offset;
      act(() => void box.dispatchEvent(new Event("scroll")));
    };
    scroll(960);
    pen("pointerdown", 150);
    pen("pointermove", 147);
    // Direct host/programmatic jump (e.g. sticky-to-bottom or anchor adjustment) under resting pen.
    scroll(1160);
    expect(calls).toEqual([]);
    pen("pointerup", 147);
    expect(calls).toEqual([]);
    // A real pen drag with matching pointer displacement still fires begin/end.
    pen("pointerdown", 200);
    pen("pointermove", 150);
    scroll(1210);
    pen("pointerup", 150);
    expect(calls).toEqual(["begin 1160", "end 1210"]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("handles touchstart before pointerdown, non-element targets, and detached original touch targets", () => {
  const calls: string[] = [];
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const renderRows = (showRow: boolean) =>
    act(() =>
      root.render(
        <ScrollView
          testID="wk-scroller"
          onScrollBeginDrag={(e) => calls.push("begin " + e.nativeEvent.contentOffset.y)}
          onScrollEndDrag={(e) => calls.push("end " + e.nativeEvent.contentOffset.y)}
        >
          {showRow ? <View testID="wk-row">label</View> : null}
          <View testID="wk-other" />
        </ScrollView>,
      ),
    );
  try {
    renderRows(true);
    const box = document.querySelector<HTMLElement>('[data-testid="wk-scroller"]')!;
    const row = document.querySelector<HTMLElement>('[data-testid="wk-row"]')!;
    const textNode = row.firstChild!;
    const touch = (type: string, id: number, clientY: number, target: EventTarget = row) => {
      const event = new Event(type, { bubbles: true });
      Object.assign(event, { changedTouches: [{ identifier: id, clientX: 100, clientY, target }] });
      act(() => void target.dispatchEvent(event));
    };
    const point = (type: string, id: number, clientY: number, target: EventTarget = row) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: 100, clientY });
      Object.assign(event, { pointerType: "touch", pointerId: id });
      act(() => void target.dispatchEvent(event));
    };
    const scroll = (offset: number) => {
      box.scrollTop = offset;
      act(() => void box.dispatchEvent(new Event("scroll")));
    };

    // WebKit order: touchstart BEFORE pointerdown, real pan past pointercancel.
    scroll(100);
    touch("touchstart", 1, 200, textNode);
    point("pointerdown", 11, 200, row);
    touch("touchmove", 1, 190, textNode);
    point("pointermove", 11, 190, row);
    point("pointercancel", 11, 190, row);
    touch("touchmove", 1, 150, textNode);
    scroll(140);
    // Detach the original touch target mid-drag: touchend only fires on the detached node.
    renderRows(false);
    touch("touchmove", 1, 120, textNode);
    scroll(170);
    touch("touchend", 1, 120, textNode);
    expect(calls).toEqual(["begin 100", "end 170"]);

    // WebKit order: programmatic scroll under resting finger does not trigger a drag.
    calls.length = 0;
    const other = document.querySelector<HTMLElement>('[data-testid="wk-other"]')!;
    touch("touchstart", 2, 200, other);
    point("pointerdown", 12, 200, other);
    touch("touchmove", 2, 197, other);
    point("pointermove", 12, 197, other);
    scroll(270);
    point("pointerup", 12, 197, document.body);
    touch("touchend", 2, 197, other);
    expect(calls).toEqual([]);

    // Next touch drag works after outside release.
    point("pointerdown", 13, 200, other);
    touch("touchstart", 3, 200, other);
    point("pointermove", 13, 170, other);
    point("pointercancel", 13, 170, other);
    touch("touchmove", 3, 140, other);
    scroll(310);
    touch("touchend", 3, 140, other);
    expect(calls).toEqual(["begin 270", "end 310"]);

    // A second finger can take over even if a third taps the same row during the pan.
    calls.length = 0;
    point("pointerdown", 14, 100, other);
    touch("touchstart", 4, 100, other);
    point("pointerdown", 15, 250, other);
    touch("touchstart", 5, 250, other);
    point("pointerup", 14, 100, other);
    touch("touchend", 4, 100, other);
    point("pointercancel", 15, 250, other);
    touch("touchmove", 5, 210, other);
    scroll(350);
    point("pointerdown", 16, 210, other);
    touch("touchstart", 6, 210, other);
    point("pointerup", 16, 210, other);
    touch("touchend", 6, 210, other);
    expect(calls).toEqual(["begin 310"]);
    touch("touchmove", 5, 180, other);
    scroll(380);
    touch("touchend", 5, 180, other);
    expect(calls).toEqual(["begin 310", "end 380"]);

    // The browser can take a vertical pan even with a larger horizontal component.
    calls.length = 0;
    point("pointerdown", 17, 200, other);
    touch("touchstart", 7, 200, other);
    const move = new MouseEvent("pointermove", { bubbles: true, clientX: 115, clientY: 188 });
    Object.assign(move, { pointerType: "touch", pointerId: 17 });
    act(() => void other.dispatchEvent(move));
    point("pointercancel", 17, 188, other);
    scroll(390);
    touch("touchend", 7, 188, other);
    expect(calls).toEqual(["begin 380", "end 390"]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("recognizes a real touch scroll before or without pointercancel without misclassifying a resting jump", () => {
  const calls: string[] = [];
  const at = render(
    <ScrollView
      testID="no-cancel-scroller"
      onScrollBeginDrag={(e) => calls.push("begin " + e.nativeEvent.contentOffset.y)}
      onScrollEndDrag={(e) => calls.push("end " + e.nativeEvent.contentOffset.y)}
    >
      <View testID="no-cancel-row" />
    </ScrollView>,
  );
  const box = at("no-cancel-scroller");
  const row = at("no-cancel-row");
  const touch = (type: string, id: number, clientY: number) => {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, {
      changedTouches: [{ identifier: id, clientX: 100, clientY, target: row }],
    });
    act(() => void row.dispatchEvent(event));
  };
  const point = (type: string, id: number, clientY: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: 100, clientY });
    Object.assign(event, { pointerType: "touch", pointerId: id });
    act(() => void row.dispatchEvent(event));
  };
  const scroll = (offset: number) => {
    box.scrollTop = offset;
    act(() => void box.dispatchEvent(new Event("scroll")));
  };

  // Real touch scroll without pointercancel.
  scroll(100);
  point("pointerdown", 41, 200);
  touch("touchstart", 5, 200);
  point("pointermove", 41, 150);
  touch("touchmove", 5, 150);
  scroll(150);
  point("pointermove", 41, 100);
  touch("touchmove", 5, 100);
  scroll(200);
  point("pointerup", 41, 100);
  touch("touchend", 5, 100);
  expect(calls).toEqual(["begin 100", "end 200"]);

  // Real touch scroll BEFORE pointercancel: pointercancel must not prematurely end the drag.
  calls.length = 0;
  point("pointerdown", 42, 200);
  touch("touchstart", 6, 200);
  point("pointermove", 42, 160);
  touch("touchmove", 6, 160);
  scroll(230);
  point("pointercancel", 42, 160);
  touch("touchmove", 6, 110);
  scroll(280);
  touch("touchend", 6, 110);
  expect(calls).toEqual(["begin 200", "end 280"]);
});

it("keeps a message below a partially visible header through estimated and measured prepends", () => {
  const ref = createRef<React.ComponentRef<typeof LegendList>>();
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
  if (!document.fonts)
    Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  const animations = Object.getOwnPropertyDescriptor(document, "getAnimations");
  Object.defineProperty(document, "getAnimations", { configurable: true, value: () => [] });
  const rows = Array.from({ length: 20 }, (_, index) => String(index));
  const show = () =>
    act(() =>
      root.render(
        <LegendList
          ref={ref}
          data={[...rows]}
          keyExtractor={String}
          renderItem={({ item }) => <Text>{String(item)}</Text>}
          renderScrollComponent={ScrollView}
          ListHeaderComponent={<View />}
          maintainVisibleContentPosition
          maintainScrollAtEnd
          initialScrollAtEnd
        />,
      ),
    );
  try {
    show();
    const box = parent.querySelector<HTMLElement>('[role="list"]')!;
    const state = ref.current!.getState();
    state.partMeasured("headerSize", 100);
    act(() => {
      ref.current!.anchorVisibleContent();
    });
    const scroll = (offset: number) => {
      box.scrollTop = offset;
      act(() => void box.dispatchEvent(new Event("scroll")));
    };
    scroll(50);
    rows.unshift("earliest", "older");
    show();
    expect(box.scrollTop).toBe(250);
    scroll(250);
    act(() => {
      for (const node of parent.querySelectorAll<HTMLElement>("*")) {
        const height = ["earliest", "older"].includes(node.textContent ?? "") ? 140 : 100;
        Object.assign(node.style, {
          boxSizing: "border-box",
          width: "320px",
          height: height + "px",
        });
        Object.defineProperty(node, "getClientRects", {
          value: () => [node.getBoundingClientRect()],
        });
      }
      const pending = Array.from(frames.values());
      frames.clear();
      for (const frame of pending) frame(16);
    });
    expect(box.scrollTop).toBe(330);
    // A full page may contain unmounted rows. The host knows their positions.
    scroll(50);
    state.viewportMeasured(420);
    rows.unshift(...Array.from({ length: 20 }, (_, i) => "page-" + i));
    show();
    // jsdom reports zero layout height to the virtual host until a measurement arrives.
    expect(box.scrollTop).toBe(2000);
    scroll(2620);
    act(() => {
      const pending = Array.from(frames.values());
      frames.clear();
      for (const frame of pending) frame(32);
    });
    expect(box.scrollTop).toBe(2570);
  } finally {
    act(() => root.unmount());
    if (animations) Object.defineProperty(document, "getAnimations", animations);
    else Reflect.deleteProperty(document, "getAnimations");
    if (fonts) Object.defineProperty(document, "fonts", fonts);
    else Reflect.deleteProperty(document, "fonts");
    parent.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps LegendList touch drags working across pre-active scrollToOffset, resting pen jumps, and touchstart-first pans", () => {
  const ref = createRef<React.ComponentRef<typeof LegendList>>();
  const events: string[] = [];
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
  if (!document.fonts)
    Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  try {
    act(() =>
      root.render(
        <LegendList
          ref={ref}
          renderScrollComponent={ScrollView}
          data={["a", "b", "c", "d", "e"]}
          renderItem={({ item }) => <Text>{item}</Text>}
          onScrollBeginDrag={({ nativeEvent }) =>
            events.push("begin " + nativeEvent.contentOffset.y)
          }
          onScrollEndDrag={({ nativeEvent }) => events.push("end " + nativeEvent.contentOffset.y)}
        />,
      ),
    );
    const list = parent.querySelector<HTMLElement>('[role="list"]')!;
    const point = (type: string, pointerType: string, id: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: 50, clientY });
      Object.assign(event, { pointerId: id, pointerType });
      act(() => void list.dispatchEvent(event));
    };
    const touch = (type: string, id: number, clientY: number) => {
      const event = new Event(type, { bubbles: true });
      Object.assign(event, {
        changedTouches: [{ identifier: id, clientX: 50, clientY, target: list }],
      });
      act(() => void list.dispatchEvent(event));
    };
    const scroll = (offset: number) => {
      list.scrollTop = offset;
      act(() => void list.dispatchEvent(new Event("scroll")));
    };

    // 1. Pre-active scrollToOffset keeps the same finger's subsequent drag working.
    scroll(40);
    point("pointerdown", "touch", 51, 200);
    touch("touchstart", 11, 200);
    point("pointermove", "touch", 51, 197);
    act(() => void ref.current!.scrollToOffset({ offset: 140, animated: false }));
    scroll(140);
    expect(events).toEqual([]);
    point("pointermove", "touch", 51, 170);
    point("pointercancel", "touch", 51, 170);
    touch("touchmove", 11, 130);
    scroll(180);
    touch("touchend", 11, 130);
    expect(events).toEqual(["begin 140", "end 180"]);

    // 2. Resting pen with 3px jitter + programmatic scrollToOffset / jump does not fire drag.
    events.length = 0;
    point("pointerdown", "pen", 52, 150);
    point("pointermove", "pen", 52, 147);
    act(() => void ref.current!.scrollToOffset({ offset: 142, animated: false }));
    scroll(142);
    scroll(342);
    point("pointerup", "pen", 52, 147);
    expect(events).toEqual([]);

    // 3. WebKit order (touchstart BEFORE pointerdown) on LegendList works end-to-end.
    touch("touchstart", 12, 200);
    point("pointerdown", "touch", 53, 200);
    touch("touchmove", 12, 185);
    point("pointermove", "touch", 53, 185);
    point("pointercancel", "touch", 53, 185);
    touch("touchmove", 12, 145);
    scroll(382);
    touch("touchend", 12, 145);
    expect(events).toEqual(["begin 342", "end 382"]);
  } finally {
    act(() => root.unmount());
    parent.remove();
    if (fonts) Object.defineProperty(document, "fonts", fonts);
    else Reflect.deleteProperty(document, "fonts");
    vi.unstubAllGlobals();
  }
});

it("does not read host scroll offsets during programmatic scrollTo/scrollToEnd without a live pre-active contact", () => {
  const plainRef = createRef<React.ComponentRef<typeof ScrollView>>();
  const trackedRef = createRef<React.ComponentRef<typeof ScrollView>>();
  const plainListRef = createRef<React.ComponentRef<typeof LegendList>>();
  const trackedListRef = createRef<React.ComponentRef<typeof LegendList>>();
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
  if (!document.fonts)
    Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  const watchScrollTop = (node: HTMLElement) => {
    let value = 0;
    let reads = 0;
    Object.defineProperty(node, "scrollTop", {
      configurable: true,
      get() {
        reads += 1;
        return value;
      },
      set(next: number) {
        value = next;
      },
    });
    return {
      get reads() {
        return reads;
      },
      reset() {
        reads = 0;
      },
      set(next: number) {
        value = next;
      },
    };
  };
  try {
    act(() =>
      root.render(
        <>
          <ScrollView ref={plainRef}>
            <View testID="plain-row" />
          </ScrollView>
          <ScrollView ref={trackedRef} onScrollBeginDrag={() => {}} onScrollEndDrag={() => {}}>
            <View testID="tracked-row" />
          </ScrollView>
          <LegendList
            ref={plainListRef}
            renderScrollComponent={ScrollView}
            data={["a", "b", "c"]}
            renderItem={({ item }) => <Text>{item}</Text>}
          />
          <LegendList
            ref={trackedListRef}
            renderScrollComponent={ScrollView}
            data={["a", "b", "c"]}
            renderItem={({ item }) => <Text>{item}</Text>}
            onScrollBeginDrag={() => {}}
            onScrollEndDrag={() => {}}
          />
        </>,
      ),
    );

    const plainBox = plainRef.current!.getScrollableNode() as HTMLElement;
    const trackedBox = trackedRef.current!.getScrollableNode() as HTMLElement;
    plainBox.scrollTo = () => {};
    trackedBox.scrollTo = () => {};
    const plainSpy = watchScrollTop(plainBox);
    const trackedSpy = watchScrollTop(trackedBox);

    // 1. ScrollView without begin/end callbacks: zero reads.
    plainRef.current!.scrollTo({ y: 80, animated: false });
    plainRef.current!.scrollToEnd({ animated: false });
    expect(plainSpy.reads).toBe(0);

    // 2. ScrollView with callbacks, idle (no live contact): zero reads.
    trackedRef.current!.scrollTo({ y: 80, animated: false });
    trackedRef.current!.scrollToEnd({ animated: false });
    expect(trackedSpy.reads).toBe(0);

    // 3. ScrollView with callbacks, already-active drag: zero reads on scrollTo.
    const trackedRow = trackedBox.querySelector('[data-testid="tracked-row"]')!;
    const point = (type: string, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, clientY });
      Object.assign(ev, { pointerType: "touch", pointerId: 61 });
      act(() => void trackedRow.dispatchEvent(ev));
    };
    point("pointerdown", 100);
    point("pointermove", 80);
    trackedSpy.set(20);
    act(() => void trackedBox.dispatchEvent(new Event("scroll")));
    trackedSpy.reset();
    trackedRef.current!.scrollTo({ y: 120, animated: false });
    expect(trackedSpy.reads).toBe(0);
    point("pointerup", 80);

    // 4. LegendList after a released contact (portRef cached, no live contact):
    // programmaticScroll adds zero host scrollTop reads beyond a callback-free LegendList.
    const lists = parent.querySelectorAll<HTMLElement>('[role="list"]');
    const plainListNode = lists[0]!;
    const trackedListNode = lists[1]!;
    const down = new MouseEvent("pointerdown", { bubbles: true, clientY: 100 });
    Object.assign(down, { pointerType: "touch", pointerId: 62 });
    const up = new MouseEvent("pointerup", { bubbles: true, clientY: 100 });
    Object.assign(up, { pointerType: "touch", pointerId: 62 });
    act(() => void trackedListNode.dispatchEvent(down));
    act(() => void trackedListNode.dispatchEvent(up));
    const plainListSpy = watchScrollTop(plainListNode);
    const trackedListSpy = watchScrollTop(trackedListNode);
    act(() => void plainListRef.current!.scrollToOffset({ offset: 60, animated: false }));
    act(() => void trackedListRef.current!.scrollToOffset({ offset: 60, animated: false }));
    expect(trackedListSpy.reads).toBe(plainListSpy.reads);
  } finally {
    act(() => root.unmount());
    parent.remove();
    if (fonts) Object.defineProperty(document, "fonts", fonts);
    else Reflect.deleteProperty(document, "fonts");
    vi.unstubAllGlobals();
  }
});
