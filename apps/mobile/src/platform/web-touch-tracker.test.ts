import { expect, it } from "vite-plus/test";

import { ListDrag } from "./drag-dismiss";
import { WebTouchTracker, ownerDocumentOf } from "./web-touch-tracker";

class FakeNode extends EventTarget {
  readonly nodeType: number;
  readonly ownerDocument: FakeDocument | null;
  parentNode: FakeNode | null = null;
  readonly children = new Set<FakeNode>();
  private readonly captureListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  private readonly bubbleListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  listenerCount = 0;

  constructor(nodeType: number, ownerDocument: FakeDocument | null) {
    super();
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
  }

  get isConnected(): boolean {
    let cursor: FakeNode | null = this;
    while (cursor) {
      if (cursor.nodeType === 9) return true;
      cursor = cursor.parentNode;
    }
    return false;
  }

  append(child: FakeNode): FakeNode {
    child.remove();
    child.parentNode = this;
    this.children.add(child);
    return child;
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.delete(this);
    this.parentNode = null;
  }

  contains(other: EventTarget | null): boolean {
    if (other === this) return true;
    let cursor = other instanceof FakeNode ? other.parentNode : null;
    while (cursor) {
      if (cursor === this) return true;
      cursor = cursor.parentNode;
    }
    return false;
  }

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (!listener) return;
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const map = capture ? this.captureListeners : this.bubbleListeners;
    let bucket = map.get(type);
    if (!bucket) {
      bucket = new Set();
      map.set(type, bucket);
    }
    if (!bucket.has(listener)) {
      bucket.add(listener);
      this.listenerCount += 1;
    }
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    if (!listener) return;
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const bucket = (capture ? this.captureListeners : this.bubbleListeners).get(type);
    if (bucket?.delete(listener)) {
      this.listenerCount -= 1;
    }
  }

  dispatchTree(event: Event) {
    Object.defineProperty(event, "target", { configurable: true, value: this });
    const path: Array<FakeNode> = [];
    for (let cursor: FakeNode | null = this; cursor; cursor = cursor.parentNode) {
      path.push(cursor);
    }
    for (let i = path.length - 1; i >= 0; i--) {
      const node = path[i]!;
      const listeners = node.captureListeners.get(event.type);
      if (!listeners) continue;
      for (const listener of Array.from(listeners)) {
        Object.defineProperty(event, "currentTarget", { configurable: true, value: node });
        if (typeof listener === "function") listener.call(node, event);
        else listener.handleEvent(event);
      }
    }
    for (let i = 0; i < path.length; i++) {
      const node = path[i]!;
      const listeners = node.bubbleListeners.get(event.type);
      if (listeners) {
        for (const listener of Array.from(listeners)) {
          Object.defineProperty(event, "currentTarget", { configurable: true, value: node });
          if (typeof listener === "function") listener.call(node, event);
          else listener.handleEvent(event);
        }
      }
      if (!event.bubbles) break;
    }
  }
}

class FakeDocument extends FakeNode {
  constructor() {
    super(9, null);
  }
  element(parent: FakeNode = this): FakeNode {
    return parent.append(new FakeNode(1, this));
  }
  text(parent: FakeNode): FakeNode {
    return parent.append(new FakeNode(3, this));
  }
}

function makePointerEvent(
  type: string,
  pointerId: number,
  clientX: number,
  clientY: number,
  pointerType = "touch",
) {
  const event = new Event(type, { bubbles: true });
  Object.assign(event, { pointerId, pointerType, clientX, clientY });
  return event;
}

function makeTouchEvent(
  type: string,
  touches: ReadonlyArray<{
    readonly identifier: number;
    readonly clientX: number;
    readonly clientY: number;
    readonly target: EventTarget;
  }>,
) {
  const event = new Event(type, { bubbles: true });
  Object.assign(event, { changedTouches: touches });
  return event;
}

function scrollEvent(y: number) {
  return {
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 360, height: 2000 },
      layoutMeasurement: { width: 360, height: 400 },
    },
  };
}

function pointerArg(pointerId: number, clientX: number, clientY: number) {
  return {
    pointerId,
    pointerType: "touch",
    clientX,
    clientY,
  } as unknown as React.PointerEvent;
}

it("prevents an outer tap from hijacking or disposing an inner scroller's live touch", () => {
  const doc = new FakeDocument();
  const outerBox = doc.element();
  const outerTop = doc.element(outerBox);
  const innerBox = doc.element(outerBox);
  const innerRow = doc.element(innerBox);
  const tracker = new WebTouchTracker(doc as unknown as Document);
  const release = tracker.retain();
  const outerLog: Array<string> = [];
  const innerLog: Array<string> = [];

  // Finger 1 rests on outerTop; Finger 2 lands on innerRow.
  outerTop.dispatchTree(makePointerEvent("pointerdown", 11, 80, 40));
  const unsubF1 = tracker.followPointer(
    { pointerId: 11, target: outerTop, clientX: 80, clientY: 40 },
    {
      onAttach: () => outerLog.push("f1:attach"),
      onMove: (_x, y) => outerLog.push(`f1:move:${y}`),
      onEnd: () => outerLog.push("f1:end"),
    },
  );
  outerTop.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 1, clientX: 80, clientY: 40, target: outerTop }]),
  );

  innerRow.dispatchTree(makePointerEvent("pointerdown", 12, 120, 220));
  const unsubF2Inner = tracker.followPointer(
    { pointerId: 12, target: innerRow, clientX: 120, clientY: 220 },
    {
      onAttach: () => innerLog.push("f2:attach"),
      onMove: (_x, y) => innerLog.push(`f2:move:${y}`),
      onEnd: () => innerLog.push("f2:end"),
    },
  );
  const unsubF2Outer = tracker.followPointer(
    { pointerId: 12, target: innerRow, clientX: 120, clientY: 220 },
    {
      onAttach: () => outerLog.push("f2:attach"),
      onMove: (_x, y) => outerLog.push(`f2:move:${y}`),
      onEnd: () => outerLog.push("f2:end"),
    },
  );
  innerRow.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 2, clientX: 120, clientY: 220, target: innerRow }]),
  );

  // Finger 1 lifts; Finger 3 taps outerTop in Chromium pointerdown-before-touchstart order and lifts.
  outerTop.dispatchTree(makePointerEvent("pointerup", 11, 80, 40));
  unsubF1(true);
  outerTop.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 1, clientX: 80, clientY: 40, target: outerTop }]),
  );

  outerTop.dispatchTree(makePointerEvent("pointerdown", 13, 80, 50));
  const unsubF3 = tracker.followPointer(
    { pointerId: 13, target: outerTop, clientX: 80, clientY: 50 },
    {
      onAttach: () => outerLog.push("f3:attach"),
      onMove: (_x, y) => outerLog.push(`f3:move:${y}`),
      onEnd: () => outerLog.push("f3:end"),
    },
  );
  outerTop.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 3, clientX: 80, clientY: 50, target: outerTop }]),
  );
  outerTop.dispatchTree(makePointerEvent("pointerup", 13, 80, 50));
  unsubF3(true);
  outerTop.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 3, clientX: 80, clientY: 50, target: outerTop }]),
  );

  // Finger 2 pans past pointercancel; tid=2 must remain live and deliver touchmove and touchend.
  innerRow.dispatchTree(makePointerEvent("pointercancel", 12, 120, 200));
  innerRow.dispatchTree(
    makeTouchEvent("touchmove", [{ identifier: 2, clientX: 120, clientY: 160, target: innerRow }]),
  );
  innerRow.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 2, clientX: 120, clientY: 160, target: innerRow }]),
  );
  unsubF2Inner(false);
  unsubF2Outer(false);

  expect(innerLog).toEqual(["f2:attach", "f2:move:160", "f2:end"]);
  expect(outerLog).toEqual(["f1:attach", "f2:attach", "f3:attach", "f2:move:160", "f2:end"]);
  expect(innerRow.listenerCount).toBe(0);
  expect(outerTop.listenerCount).toBe(0);

  release();
  expect(doc.listenerCount).toBe(0);
});

it("keeps unsubscribed touches bound to their pointerId so a later finger on the same target cannot steal them", () => {
  const doc = new FakeDocument();
  const row = doc.element();
  const tracker = new WebTouchTracker(doc as unknown as Document);
  const release = tracker.retain();
  const logF3: Array<string> = [];

  // Finger 1 lands on row without any scroller subscribing (e.g. inner control stopped propagation).
  row.dispatchTree(makePointerEvent("pointerdown", 1, 100, 100));
  row.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 1, clientX: 100, clientY: 100, target: row }]),
  );
  // Finger 2 also lands on row at another coordinate without subscribing.
  row.dispatchTree(makePointerEvent("pointerdown", 2, 200, 250));
  row.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 2, clientX: 200, clientY: 250, target: row }]),
  );
  // Finger 1 lifts; Finger 2 stays resting.
  row.dispatchTree(makePointerEvent("pointerup", 1, 100, 100));
  row.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 1, clientX: 100, clientY: 100, target: row }]),
  );

  // Finger 3 lands on the same row element in Chromium order; it must bind tid=3, not tid=2.
  row.dispatchTree(makePointerEvent("pointerdown", 3, 100, 220));
  const unsubF3 = tracker.followPointer(
    { pointerId: 3, target: row, clientX: 100, clientY: 220 },
    {
      onAttach: () => logF3.push("attach"),
      onMove: (_x, y) => logF3.push(`move:${y}`),
      onEnd: () => logF3.push("end"),
    },
  );
  row.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 3, clientX: 100, clientY: 220, target: row }]),
  );
  row.dispatchTree(makePointerEvent("pointercancel", 3, 100, 200));
  row.dispatchTree(
    makeTouchEvent("touchmove", [{ identifier: 3, clientX: 100, clientY: 160, target: row }]),
  );
  row.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 3, clientX: 100, clientY: 160, target: row }]),
  );
  unsubF3(false);
  expect(logF3).toEqual(["attach", "move:160", "end"]);

  // Finger 2 lifting later cleans up its remaining touch listeners.
  row.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 2, clientX: 200, clientY: 250, target: row }]),
  );
  expect(row.listenerCount).toBe(0);

  release();
  expect(doc.listenerCount).toBe(0);
});

it("pairs simultaneous touches in WebKit touchstart-first order and cleans up detached targets", () => {
  const doc = new FakeDocument();
  const tracker = new WebTouchTracker(doc as unknown as Document);
  const release = tracker.retain();
  const rowA = doc.element();
  const textA = doc.text(rowA);
  const rowB = doc.element();
  const logA: Array<string> = [];
  const logB: Array<string> = [];

  // Simultaneous touchstart with two fingers before pointerdown (WebKit order).
  textA.dispatchTree(
    makeTouchEvent("touchstart", [
      { identifier: 10, clientX: 50, clientY: 100, target: textA },
      { identifier: 20, clientX: 200, clientY: 250, target: rowB },
    ]),
  );
  rowA.dispatchTree(makePointerEvent("pointerdown", 101, 50, 100));
  rowB.dispatchTree(makePointerEvent("pointerdown", 102, 200, 250));

  const unsubA = tracker.followPointer(
    { pointerId: 101, target: rowA, clientX: 50, clientY: 100 },
    {
      onAttach: () => logA.push("attach"),
      onMove: (_x, y) => logA.push(`move:${y}`),
      onEnd: () => logA.push("end"),
    },
  );
  const unsubB = tracker.followPointer(
    { pointerId: 102, target: rowB, clientX: 200, clientY: 250 },
    {
      onAttach: () => logB.push("attach"),
      onMove: (_x, y) => logB.push(`move:${y}`),
      onEnd: () => logB.push("end"),
    },
  );

  // Detach textA mid-gesture; only directTarget listeners receive its touchmove/touchend.
  rowA.remove();
  textA.dispatchTree(
    makeTouchEvent("touchmove", [{ identifier: 10, clientX: 50, clientY: 70, target: textA }]),
  );
  rowB.dispatchTree(makePointerEvent("pointerup", 102, 200, 250));
  unsubB(true);
  // Lifting pointer 102 must not disturb touch 10 on detached textA.
  textA.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 10, clientX: 50, clientY: 70, target: textA }]),
  );
  unsubA(false);

  expect(logA).toEqual(["attach", "move:70", "end"]);
  expect(logB).toEqual(["attach"]);
  expect(textA.listenerCount).toBe(0);
  expect(rowB.listenerCount).toBe(0);

  release();
  expect(doc.listenerCount).toBe(0);
});

it("keeps a shared nested touch alive across partial unmount and only disposes on last pointerup", () => {
  const doc = new FakeDocument();
  const row = doc.element();
  const tracker = new WebTouchTracker(doc as unknown as Document);
  const release = tracker.retain();
  const outerLog: Array<string> = [];

  row.dispatchTree(makePointerEvent("pointerdown", 1, 100, 200));
  const unsubInner = tracker.followPointer(
    { pointerId: 1, target: row, clientX: 100, clientY: 200 },
    { onMove: () => {}, onEnd: () => {} },
  );
  const unsubOuter = tracker.followPointer(
    { pointerId: 1, target: row, clientX: 100, clientY: 200 },
    {
      onAttach: () => outerLog.push("attach"),
      onMove: (_x, y) => outerLog.push(`move:${y}`),
      onEnd: () => outerLog.push("end"),
    },
  );
  row.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 1, clientX: 100, clientY: 200, target: row }]),
  );
  row.dispatchTree(makePointerEvent("pointercancel", 1, 100, 180));

  // Inner unmounts mid-pan; outer still receives touchmove and touchend.
  unsubInner(false);
  row.dispatchTree(
    makeTouchEvent("touchmove", [{ identifier: 1, clientX: 100, clientY: 130, target: row }]),
  );
  row.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 1, clientX: 100, clientY: 130, target: row }]),
  );
  unsubOuter(false);
  expect(outerLog).toEqual(["attach", "move:130", "end"]);

  // Synthetic pointerup without touchend disposes only after the last subscriber releases.
  row.dispatchTree(makePointerEvent("pointerdown", 2, 100, 200));
  const a = tracker.followPointer(
    { pointerId: 2, target: row, clientX: 100, clientY: 200 },
    { onMove: () => {}, onEnd: () => {} },
  );
  const b = tracker.followPointer(
    { pointerId: 2, target: row, clientX: 100, clientY: 200 },
    { onMove: () => {}, onEnd: () => {} },
  );
  row.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 2, clientX: 100, clientY: 200, target: row }]),
  );
  expect(row.listenerCount).toBe(3);
  a(true);
  expect(row.listenerCount).toBe(3);
  b(true);
  expect(row.listenerCount).toBe(0);

  release();
  expect(doc.listenerCount).toBe(0);
});

it("clears unpaired pending pointers on pointercancel and safely guards non-DOM targets", () => {
  const doc = new FakeDocument();
  const row = doc.element();
  const tracker = new WebTouchTracker(doc as unknown as Document);
  const release = tracker.retain();
  const log: Array<string> = [];

  expect(ownerDocumentOf(null)).toBeUndefined();
  expect(ownerDocumentOf(undefined)).toBeUndefined();
  expect(ownerDocumentOf(doc as unknown as Document)).toBe(doc);
  expect(ownerDocumentOf(row)).toBe(doc);

  // Pointer 7 cancels without any touchstart, then pointerId 7 is reused with a real touch.
  row.dispatchTree(makePointerEvent("pointerdown", 7, 100, 100));
  const first = tracker.followPointer(
    { pointerId: 7, target: row, clientX: 100, clientY: 100 },
    { onMove: () => log.push("stale"), onEnd: () => log.push("stale-end") },
  );
  row.dispatchTree(makePointerEvent("pointercancel", 7, 100, 100));
  first(true);

  row.dispatchTree(makePointerEvent("pointerdown", 7, 100, 250));
  const second = tracker.followPointer(
    { pointerId: 7, target: row, clientX: 100, clientY: 250 },
    {
      onAttach: () => log.push("attach"),
      onMove: (_x, y) => log.push(`move:${y}`),
      onEnd: () => log.push("end"),
    },
  );
  row.dispatchTree(
    makeTouchEvent("touchstart", [{ identifier: 9, clientX: 100, clientY: 250, target: row }]),
  );
  row.dispatchTree(
    makeTouchEvent("touchmove", [{ identifier: 9, clientX: 100, clientY: 210, target: row }]),
  );
  row.dispatchTree(
    makeTouchEvent("touchend", [{ identifier: 9, clientX: 100, clientY: 210, target: row }]),
  );
  second(false);
  expect(log).toEqual(["attach", "move:210", "end"]);

  release();
  expect(doc.listenerCount).toBe(0);
});

it("allows a second contact to scroll while a first contact rests or after it lifts, without ending active drags on extra taps", () => {
  const drag = new ListDrag(false);
  const log: Array<string> = [];
  drag.setEndListener((event) => log.push(`end:${event.nativeEvent.contentOffset.y}`));
  const begin = (event: ReturnType<typeof scrollEvent>) =>
    log.push(`begin:${event.nativeEvent.contentOffset.y}`);

  drag.scrolled(scrollEvent(200), begin);

  // Finger 1 rests while Finger 2 scrolls and lifts.
  drag.down(pointerArg(1, 100, 60));
  drag.down(pointerArg(2, 100, 220));
  drag.move(pointerArg(2, 100, 160));
  drag.scrolled(scrollEvent(260), begin);
  drag.up({ pointerId: 2 });
  expect(log).toEqual(["begin:200", "end:260"]);

  // Resting Finger 1 lifting does not emit a duplicate end.
  drag.up({ pointerId: 1 });
  expect(log).toEqual(["begin:200", "end:260"]);
  expect(drag.hasContact).toBe(false);

  // Finger 3 rests, Finger 4 lands, Finger 3 lifts, then Finger 4 scrolls.
  log.length = 0;
  drag.down(pointerArg(3, 100, 60));
  drag.down(pointerArg(4, 100, 220));
  drag.up({ pointerId: 3 });
  drag.move(pointerArg(4, 100, 160));
  drag.scrolled(scrollEvent(320), begin);
  // Finger 5 taps and lifts mid-drag without ending Finger 4's active drag.
  drag.down(pointerArg(5, 100, 300));
  drag.up({ pointerId: 5 });
  expect(log).toEqual(["begin:260"]);
  drag.move(pointerArg(4, 100, 130));
  drag.scrolled(scrollEvent(350), begin);
  drag.up({ pointerId: 4 });
  expect(log).toEqual(["begin:260", "end:350"]);
  expect(drag.hasContact).toBe(false);
});
