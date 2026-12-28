/** @jsxImportSource react */
import { View } from "@bake-native/react";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Gesture, GestureDetector } from "./gestures";
import { Pressable } from "./views";
import Swipeable, { type SwipeableMethods } from "./swipeable";

let root: Root;
let host: HTMLElement;
let calls: Array<string>;
let fontsDescriptor: PropertyDescriptor | undefined;
let animationsDescriptor: PropertyDescriptor | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom has neither ResizeObserver nor document.fonts/getAnimations that View's onLayout observes.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  fontsDescriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  if (!document.fonts)
    Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  animationsDescriptor = Object.getOwnPropertyDescriptor(document, "getAnimations");
  Object.defineProperty(document, "getAnimations", { configurable: true, value: () => [] });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  calls = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  if (animationsDescriptor) Object.defineProperty(document, "getAnimations", animationsDescriptor);
  else Reflect.deleteProperty(document, "getAnimations");
  if (fontsDescriptor) Object.defineProperty(document, "fonts", fontsDescriptor);
  else Reflect.deleteProperty(document, "fonts");
  vi.unstubAllGlobals();
});

// Supply jsdom layout geometry for Swipeable's action container so real View.onLayout measures it.
async function measureActions(testId: string, width = 80, height = 40) {
  const box = host.querySelector<HTMLElement>(`[data-testid=${testId}]`)!.parentElement!;
  Object.assign(box.style, {
    boxSizing: "border-box",
    width: `${width}px`,
    height: `${height}px`,
  });
  Object.defineProperty(box, "getClientRects", {
    configurable: true,
    value: () => [box.getBoundingClientRect()],
  });
  await act(
    async () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
}

const log = (name: string) => () => void calls.push(name);
const draw = (element: ReactElement) => act(() => root.render(element));
const target = () => host.querySelector<HTMLElement>("[data-testid=target]")!;
/** jsdom has no `PointerEvent` that carries every field. React reads `pointerover` as an enter. */
function point(type: string, clientX = 0, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 0 });
  Object.assign(event, { pointerId, pointerType: "touch" });
  act(() => void target().dispatchEvent(event));
}

describe("GestureDetector", () => {
  const pan = Gesture.Pan()
    .minDistance(5)
    .onBegin(log("begin"))
    .onStart(log("start"))
    .onUpdate(({ translationX }) => void calls.push(`update ${translationX}`))
    .onEnd((_event, success) => void calls.push(`end ${success}`))
    .onFinalize((_event, success) => void calls.push(`finalize ${success}`));
  const child = (
    <View
      testID="target"
      onPointerDown={log("own down")}
      onPointerMove={log("own move")}
      onPointerUp={log("own up")}
      onPointerCancel={log("own cancel")}
      onPointerEnter={log("own enter")}
      onPointerLeave={log("own leave")}
    />
  );

  it("runs a drag after the child's own handlers, for the first pointer only", () => {
    draw(<GestureDetector gesture={pan}>{child}</GestureDetector>);
    point("pointerdown");
    point("pointerdown", 0, 2);
    point("pointermove", 20);
    point("pointermove", 40, 2);
    point("pointerup", 20);
    expect(calls).toEqual([
      "own down",
      "begin",
      "own down",
      "own move",
      "start",
      "update 0",
      "own move",
      "own up",
      "end true",
      "finalize true",
    ]);
  });

  it("keeps a drag through a render with new handlers, and reports a cancel", () => {
    draw(<GestureDetector gesture={pan}>{child}</GestureDetector>);
    const before = target();
    point("pointerdown");
    draw(<GestureDetector gesture={pan.onBegin(log("other"))}>{child}</GestureDetector>);
    expect(target()).toBe(before);
    calls = [];
    point("pointermove", 20);
    point("pointercancel", 20);
    expect(calls).toEqual([
      "own move",
      "start",
      "update 0",
      "own cancel",
      "end false",
      "finalize false",
    ]);
  });

  it("taps where a drag did not start, and hovers", () => {
    const tap = Gesture.Tap().onEnd(log("tap"));
    const hover = Gesture.Hover().onBegin(log("hover")).onFinalize(log("hover over"));
    draw(
      <GestureDetector gesture={Gesture.Exclusive(pan.minDistance(50), tap, hover)}>
        {child}
      </GestureDetector>,
    );
    point("pointerover");
    point("pointerdown");
    point("pointerup", 3);
    point("pointerout");
    expect(calls).toEqual([
      "own enter",
      "hover",
      "own down",
      "begin",
      "own up",
      "finalize false",
      "tap",
      "own leave",
      "hover over",
    ]);
  });

  it("leaves the child alone while the gesture is off, and keeps its ref", () => {
    const refs: Array<unknown> = [];
    draw(
      <GestureDetector gesture={pan.enabled(false)}>
        <View
          testID="target"
          ref={(view) => void refs.push(view)}
          onPointerDown={log("own down")}
        />
      </GestureDetector>,
    );
    point("pointerdown");
    expect(calls).toEqual(["own down"]);
    expect(refs[0]).toBeTruthy();
  });
});

describe("Pinch", () => {
  const events: Array<string> = [];
  const at = (event: { focalX: number; scale: number; numberOfPointers: number }) =>
    `${event.focalX} x${event.scale} of ${event.numberOfPointers}`;
  const pinch = Gesture.Pinch()
    .onStart((event) => void events.push(`pinch ${at(event)}`))
    .onUpdate((event) => void events.push(`zoom ${at(event)}`))
    .onFinalize((_event, success) => void events.push(`pinched ${success}`));
  const drag = Gesture.Pan()
    .minDistance(5)
    .onStart(() => void events.push("drag"))
    .onUpdate(({ translationX }) => void events.push(`dragged ${translationX}`))
    .onEnd(() => void events.push("dropped"));
  const show = (pan = drag) => {
    events.length = 0;
    draw(
      <GestureDetector gesture={Gesture.Simultaneous(pinch, pan)}>
        <View testID="target" />
      </GestureDetector>,
    );
    target().getBoundingClientRect = () => new DOMRect(10, 0, 200, 200);
  };

  it("runs with two fingers, in the view's own coordinates", () => {
    show(drag.onTouchesDown((_event, manager) => manager.fail()));
    point("pointerdown", 50, 1);
    point("pointermove", 90, 1);
    expect(events).toEqual([]);
    point("pointermove", 50, 1);
    point("pointerdown", 100, 2);
    point("pointermove", 110, 2);
    point("pointermove", 170, 2);
    point("pointerup", 50, 1);
    point("pointermove", 190, 2);
    point("pointerup", 190, 2);
    expect(events).toEqual(["pinch 70 x1 of 2", "zoom 100 x2 of 2", "pinched true"]);
  });

  it("hands the drag to the finger that stays, without a jump", () => {
    show();
    point("pointerdown", 50, 1);
    point("pointermove", 60, 1);
    point("pointerdown", 100, 2);
    point("pointerup", 60, 1);
    point("pointermove", 105, 2);
    point("pointerup", 105, 2);
    expect(events).toEqual(["drag", "dragged 0", "dragged 5", "dropped"]);
  });

  it("asks at every finger whether the drag may run", () => {
    const touches: Array<number> = [];
    show(
      drag.onTouchesDown(({ numberOfTouches }, manager) => {
        touches.push(numberOfTouches);
        if (numberOfTouches === 2) manager.fail();
      }),
    );
    point("pointerdown", 0, 1);
    point("pointermove", 20, 1);
    point("pointerdown", 100, 2);
    point("pointermove", 40, 1);
    expect(touches).toEqual([1, 2]);
    expect(events.slice(0, 3)).toEqual(["drag", "dragged 0", "dropped"]);
    expect(events.filter((event) => event.startsWith("dragged"))).toHaveLength(1);
  });

  it("reports a canceled pinch", () => {
    show();
    point("pointerdown", 0, 1);
    point("pointerdown", 100, 2);
    point("pointermove", 150, 2);
    point("pointercancel", 150, 2);
    expect(events.at(-1)).toBe("pinched false");
  });
});

describe("Swipeable", () => {
  it("opens to the width of its actions, from a drag and from its methods", async () => {
    const methods: { current: SwipeableMethods | null } = { current: null };
    const offsets: Array<number> = [];
    draw(
      <Swipeable
        ref={methods}
        overshootRight={false}
        renderRightActions={() => <View testID="actions" />}
        onSwipeableOpenStartDrag={(direction) => void calls.push(`drag ${direction}`)}
        onSwipeableWillOpen={(direction) => void calls.push(`open ${direction}`)}
        onSwipeableWillClose={(direction) => void calls.push(`close ${direction}`)}
        onSwipeableRelease={(translation) => {
          offsets.push(translation.value);
          return false;
        }}
      >
        <View testID="target" />
      </Swipeable>,
    );
    await measureActions("actions");

    point("pointerdown");
    point("pointermove", -30);
    point("pointermove", -200);
    point("pointerup", -200);
    expect(offsets).toEqual([-80]);
    expect(calls).toEqual(["drag left", "open left"]);
    act(() => methods.current!.close());
    expect(calls.at(-1)).toBe("close right");
    act(() => methods.current!.openRight());
    expect(calls.at(-1)).toBe("open left");
  });
  it("closes an open row by a tap on it, and leaves a tap on its actions alone", async () => {
    const methods: { current: SwipeableMethods | null } = { current: null };
    draw(
      <Swipeable
        ref={methods}
        renderRightActions={() => <View testID="action" onPointerUp={log("action")} />}
        onSwipeableWillClose={log("close")}
      >
        <View testID="target" />
      </Swipeable>,
    );
    await measureActions("action");
    const tap = (element: Element) => {
      for (const type of ["pointerdown", "pointerup"]) {
        const event = new MouseEvent(type, { bubbles: true });
        Object.assign(event, { pointerId: 1, pointerType: "touch" });
        act(() => void element.dispatchEvent(event));
      }
    };
    const cover = () => target().nextElementSibling;
    tap(target());
    expect(calls).toEqual([]);
    expect(cover()).toBeNull();
    act(() => methods.current!.openRight());
    tap(host.querySelector("[data-testid=action]")!);
    expect(calls).toEqual(["action"]);
    // What covers the open row takes the tap, so nothing in the row hears it.
    tap(cover()!);
    expect(calls).toEqual(["action", "close"]);
    expect(cover()).toBeNull();
  });
  it("cancels the press under a swipe, also below a gesture of the row's own", () => {
    vi.useFakeTimers();
    draw(
      <Swipeable>
        <GestureDetector gesture={Gesture.Hover()}>
          <View>
            <Pressable testID="target" onPress={log("press")} onLongPress={log("hold")} />
          </View>
        </GestureDetector>
      </Swipeable>,
    );
    const press = (move: number, time: number) => {
      point("pointerdown");
      if (move) point("pointermove", move);
      act(() => void vi.advanceTimersByTime(time));
      point("pointerup", move);
      // A pointer's click counts as one, a screen reader's as none.
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      act(() => void target().dispatchEvent(click));
    };
    press(0, 50);
    expect(calls).toEqual(["press"]);
    press(-30, 50);
    press(-30, 600);
    expect(calls).toEqual(["press"]);
    // The next press counts, one without a pointer too.
    act(() => void vi.advanceTimersByTime(200));
    point("click");
    expect(calls).toEqual(["press", "press"]);
    press(-30, 50);
    press(0, 50);
    press(0, 600);
    expect(calls).toEqual(["press", "press", "press", "hold"]);
    vi.useRealTimers();
  });
});
