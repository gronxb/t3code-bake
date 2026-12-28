import { expect, it, vi } from "vite-plus/test";

import { DragStart, ListDrag } from "./drag-dismiss";

const make = () => {
  const started = vi.fn();
  return { started, drag: new DragStart(started) };
};

function penDrag() {
  const drag = new ListDrag();
  const events: string[] = [];
  drag.setEndListener((event) => events.push("end " + event.nativeEvent.contentOffset.y));
  const scroll = (y: number) => ({
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 300, height: 2000 },
      layoutMeasurement: { width: 300, height: 400 },
    },
  });
  const point = (clientX: number, clientY: number) => ({
    pointerType: "pen",
    pointerId: 1,
    clientX,
    clientY,
  });
  return {
    down: (y: number) => drag.down(point(100, 200) as React.PointerEvent, () => scroll(y)),
    move: (x: number, y: number) => drag.move(point(x, y)),
    report: (y: number) =>
      drag.scrolled(scroll(y), (event) =>
        events.push("begin " + event.nativeEvent.contentOffset.y),
      ),
    up: () => drag.up({ pointerId: 1 }),
    events,
  };
}

it("does not attribute a queued prepend to the pen that landed after it", () => {
  const pen = penDrag();
  pen.report(100);
  pen.down(103);
  pen.move(100, 197);
  pen.report(103);
  pen.up();
  expect(pen.events).toEqual([]);
});

it("reads the start once per contact even if the same pointer down is delivered twice", () => {
  const pen = penDrag();
  pen.down(100);
  pen.move(100, 180);
  pen.down(120);
  pen.report(120);
  pen.up();
  pen.up();
  expect(pen.events).toEqual(["begin 100", "end 120"]);
});

it("counts the vertical part of a diagonal start when the first scroll is coalesced", () => {
  const pen = penDrag();
  pen.down(100);
  pen.move(110, 192);
  pen.move(110, 185);
  pen.report(115);
  pen.up();
  expect(pen.events).toEqual(["begin 100", "end 115"]);
});

it("keeps the pen displacement across a one-pixel reversal before the first scroll", () => {
  const pen = penDrag();
  pen.down(115);
  pen.move(100, 170);
  pen.move(100, 171);
  pen.move(100, 169);
  pen.report(145);
  pen.up();
  expect(pen.events).toEqual(["begin 115", "end 145"]);
});

it("tells a drag once", () => {
  const { drag, started } = make();
  drag.pointer.onPointerDown();
  expect(started).not.toHaveBeenCalled();
  drag.scrolled();
  drag.scrolled();
  expect(started).toHaveBeenCalledTimes(1);
  drag.pointer.onPointerDown();
  drag.scrolled();
  expect(started).toHaveBeenCalledTimes(2);
});

it("takes no scroll of the app, the keyboard or a fling for a drag", () => {
  const { drag, started } = make();
  drag.scrolled();
  drag.pointer.onPointerDown();
  drag.pointer.onPointerUp();
  drag.scrolled();
  expect(started).not.toHaveBeenCalled();
});
