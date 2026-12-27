import { expect, it, vi } from "vite-plus/test";

import { DragStart } from "./drag-dismiss";

const make = () => {
  const started = vi.fn();
  return { started, drag: new DragStart(started) };
};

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
