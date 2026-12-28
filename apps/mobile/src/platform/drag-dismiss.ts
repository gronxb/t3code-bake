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
  private releaseContact?: (() => void) | undefined;
  private touchPhase?: "pending" | "panning";
  private last?: Scroll;
  private end: ScrollHandler | undefined;

  setEndListener(end: ScrollHandler | undefined) {
    this.end = end;
  }

  down(event: React.PointerEvent, readStart?: (event: React.PointerEvent) => Scroll | undefined) {
    if (this.contact || event.pointerType === "mouse") return;
    if (!this.last && readStart) this.last = readStart(event);
    this.contact = {
      id: event.pointerId,
      cross: this.horizontal ? event.clientY : event.clientX,
      along: this.horizontal ? event.clientX : event.clientY,
      delta: 0,
      axisLead: 0,
    };
    if (target !== "web" || !(event.target instanceof Element)) return;
    if (event.pointerType === "touch") {
      this.followTouch(event.target, event.pointerId);
      return;
    }
    // A pen can lift outside the scroller without delivering pointerup to it.
    const owner = event.target.ownerDocument;
    owner.addEventListener("pointerup", this.finish, true);
    owner.addEventListener("pointercancel", this.cancel, true);
    this.releaseContact = () => {
      owner.removeEventListener("pointerup", this.finish, true);
      owner.removeEventListener("pointercancel", this.cancel, true);
    };
  }
  // The browser cancels the pointer when it owns the pan. The original touch
  // target continues receiving the finger's movement and actual release.
  private followTouch(element: Element, pointerId: number) {
    let identifier: number | undefined;
    const start = (event: Event) => {
      identifier = (event as TouchEvent).changedTouches[0]?.identifier;
      if (identifier !== undefined) this.touchPhase = "pending";
    };
    const track = (event: Event) => {
      const { changedTouches } = event as TouchEvent;
      for (let i = 0; i < changedTouches.length; i++) {
        const touch = changedTouches[i]!;
        if (touch.identifier !== identifier) continue;
        if (event.type === "touchmove") {
          this.move({ pointerId, clientX: touch.clientX, clientY: touch.clientY });
        } else this.finish({ pointerId });
        return;
      }
    };
    element.addEventListener("touchstart", start, { once: true, passive: true });
    element.addEventListener("touchmove", track, { passive: true });
    element.addEventListener("touchend", track);
    element.addEventListener("touchcancel", track);
    this.releaseContact = () => {
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", track);
      element.removeEventListener("touchend", track);
      element.removeEventListener("touchcancel", track);
    };
  }
  move(event: Pick<Pointer, "pointerId" | "clientX" | "clientY">) {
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
  cancel = (event: Pick<Pointer, "pointerId">) => {
    if (event.pointerId !== this.contact?.id) return;
    // Until the browser takes over, even a matching scroll may be a list anchor correction.
    if (this.touchPhase) this.touchPhase = "panning";
    else this.finish(event);
  };
  beforeScrollTo() {
    // A page correction can move the content while the reader is still dragging.
    if (!this.active) this.finish();
  }
  finish = (event?: Pick<Pointer, "pointerId">) => {
    if (event && event.pointerId !== this.contact?.id) return;
    this.releaseContact?.();
    this.releaseContact = undefined;
    this.touchPhase = undefined;
    this.contact = undefined;
    if (this.active && this.last) {
      this.active = false;
      this.end?.(this.last);
    }
  };
  scrolled(event: Scroll, begin?: ScrollHandler) {
    const previous = this.last;
    this.last = event;
    if (this.active || this.touchPhase === "pending" || !this.contact || !previous) return;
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
  readStart?: (event: React.PointerEvent) => Scroll | undefined,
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
        onPointerCancel: gesture.cancel,
      }
    : dismiss?.pointer;
  return { gesture, pointer };
}
