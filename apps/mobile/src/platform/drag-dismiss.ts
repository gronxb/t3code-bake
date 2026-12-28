import { KeyboardController } from "@bake-native/react";
import { useLayoutEffect, useMemo, useState } from "react";

import type { NativeScrollEvent, NativeSyntheticEvent } from "./react-native-gaps";
import { target } from "./host-platform";

/** Hears a finger and a scroll view, and tells the start of a drag: a scroll under a finger that is still down. */
export class DragStart {
  private down = false;
  constructor(private readonly started: () => void) {}
  /** The host takes a drag over with a `pointercancel`, so that one does not end it. */
  readonly pointer = {
    onPointerDown: () => void (this.down = true),
    onPointerUp: () => void (this.down = false),
  };
  readonly scrolled = () => {
    if (!this.down) return;
    this.down = false;
    this.started();
  };
}

/**
 * `keyboardDismissMode="on-drag"`, which React Native does in JavaScript as well. The host does it by
 * itself on iOS, and a desktop has no such keyboard.
 */
export function useDragDismiss(mode: string | undefined): DragStart | undefined {
  const [drag] = useState(() => new DragStart(() => KeyboardController.dismiss()));
  return target === "android" && mode === "on-drag" ? drag : undefined;
}

type Scroll = NativeSyntheticEvent<NativeScrollEvent>;
type ScrollHandler = (event: Scroll) => void;
type Pointer = Pick<React.PointerEvent, "pointerId" | "pointerType" | "clientX" | "clientY">;

/**
 * Report only a pointer movement with a matching scroll before release or cancellation.
 */
export class ListDrag {
  constructor(private readonly horizontal = false) {}
  private contact?: { id: number; cross: number; along: number; delta: number; axisLead: number };
  private active = false;
  private last?: Scroll;
  private end: ScrollHandler | undefined;

  setEndListener(end: ScrollHandler | undefined) {
    this.end = end;
  }

  down(event: Pointer, readStart?: () => Scroll | undefined) {
    if (this.contact || event.pointerType === "mouse") return;
    if (!this.last && readStart) this.last = readStart();
    this.contact = {
      id: event.pointerId,
      cross: this.horizontal ? event.clientY : event.clientX,
      along: this.horizontal ? event.clientX : event.clientY,
      delta: 0,
      axisLead: 0,
    };
  }
  move(event: Pointer) {
    const contact = this.contact;
    if (!contact || contact.id !== event.pointerId) return;
    const cross = this.horizontal ? event.clientY : event.clientX;
    const along = this.horizontal ? event.clientX : event.clientY;
    const delta = along - contact.along;
    // At a clamped edge the finger can reverse before the list moves at all.
    contact.axisLead += Math.abs(delta) - Math.abs(cross - contact.cross);
    contact.cross = cross;
    contact.along = along;
    if (contact.axisLead <= 0) contact.delta = 0;
    else if (delta !== 0) contact.delta = delta;
  }
  finish = (event?: Pick<Pointer, "pointerId">) => {
    if (event && event.pointerId !== this.contact?.id) return;
    this.contact = undefined;
    if (this.active && this.last) {
      this.active = false;
      this.end?.(this.last);
    }
  };
  scrolled(event: Scroll, begin?: ScrollHandler) {
    const previous = this.last;
    this.last = event;
    if (this.active || !this.contact || !previous) return;
    const axis = this.horizontal ? "x" : "y";
    const delta = event.nativeEvent.contentOffset[axis] - previous.nativeEvent.contentOffset[axis];
    if (this.contact.delta * delta < 0) {
      this.active = true;
      begin?.(previous);
    }
  }
}

export function useScrollGesture(
  begin: ScrollHandler | undefined,
  end: ScrollHandler | undefined,
  dismiss?: DragStart,
  horizontal = false,
  readStart?: () => Scroll | undefined,
) {
  const enabled = Boolean(begin || end);
  const gesture = useMemo(
    () => (enabled ? new ListDrag(horizontal) : undefined),
    [enabled, horizontal],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the live pointer can outlast the listener installed at touch down
  useLayoutEffect(() => {
    gesture?.setEndListener(end);
  }, [gesture, end]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the external swipe gate if the host disappears during a drag
  useLayoutEffect(() => gesture?.finish, [gesture]);
  const pointer = gesture
    ? {
        onPointerDown(event: React.PointerEvent) {
          dismiss?.pointer.onPointerDown();
          gesture.down(event, readStart);
        },
        onPointerMove: (event: React.PointerEvent) => gesture.move(event),
        onPointerUp(event: React.PointerEvent) {
          dismiss?.pointer.onPointerUp();
          gesture.finish(event);
        },
        onPointerCancel: gesture.finish,
      }
    : dismiss?.pointer;
  return { gesture, pointer };
}
