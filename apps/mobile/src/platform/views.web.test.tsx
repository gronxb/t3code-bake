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
