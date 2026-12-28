import { KeyboardController } from "@bake-native/react";
import { useState } from "react";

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
 * List has no native drag or momentum events. Only report the part of a touch drag we can
 * observe: vertical pointer movement and a matching scroll before release or cancellation.
 */
export class ListDrag {
  private contact?: { id: number; x: number; y: number; dy: number; verticalLead: number };
  private active = false;
  private last?: Scroll;
  private end?: ScrollHandler;

  down(event: Pointer) {
    if (this.contact || event.pointerType === "mouse") return;
    this.contact = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      dy: 0,
      verticalLead: 0,
    };
  }
  move(event: Pointer) {
    const contact = this.contact;
    if (!contact || contact.id !== event.pointerId) return;
    const dy = event.clientY - contact.y;
    // At a clamped edge the finger can reverse before the list moves at all.
    contact.verticalLead += Math.abs(dy) - Math.abs(event.clientX - contact.x);
    contact.x = event.clientX;
    contact.y = event.clientY;
    if (contact.verticalLead <= 0) contact.dy = 0;
    else if (dy !== 0) contact.dy = dy;
  }
  finish = (event?: Pick<Pointer, "pointerId">) => {
    if (event && event.pointerId !== this.contact?.id) return;
    this.contact = undefined;
    if (this.active && this.last) {
      this.active = false;
      this.end?.(this.last);
      this.end = undefined;
    }
  };
  scrolled(event: Scroll, begin?: ScrollHandler, end?: ScrollHandler) {
    const previous = this.last;
    this.last = event;
    if (this.active || !this.contact || !previous) return;
    const delta = event.nativeEvent.contentOffset.y - previous.nativeEvent.contentOffset.y;
    if (this.contact.dy * delta < 0) {
      this.active = true;
      this.end = end;
      begin?.(previous);
    }
  }
}
