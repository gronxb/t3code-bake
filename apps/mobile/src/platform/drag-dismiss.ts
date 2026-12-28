import { KeyboardController } from "@bake-native/react";
import { useLayoutEffect, useMemo, useState } from "react";

import type { NativeScrollEvent, NativeSyntheticEvent } from "./react-native-gaps";
import { target } from "./host-platform";
import { getWebTouchTracker, ownerDocumentOf } from "./web-touch-tracker";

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

interface Contact {
  readonly id: number;
  cross: number;
  along: number;
  delta: number;
  min: number;
  max: number;
  axisLead: number;
  touchPhase?: "pending" | "panning";
  release?: (endedByPointerUp: boolean) => void;
}

/**
 * Report only a pointer movement with a matching scroll before release or cancellation.
 */
export class ListDrag {
  constructor(private readonly horizontal = false) {}
  private readonly contacts = new Map<number, Contact>();
  private active = false;
  private activeContactId?: number;
  private programmaticTarget?: number;
  private smoothEnd?: number;
  private last?: Scroll;
  private end: ScrollHandler | undefined;

  get hasContact(): boolean {
    return this.contacts.size > 0;
  }
  get isActive(): boolean {
    return this.active;
  }
  get lastEvent(): Scroll | undefined {
    return this.last;
  }
  get lastOffset(): number | undefined {
    return this.last?.nativeEvent.contentOffset[this.horizontal ? "x" : "y"];
  }

  setEndListener(end: ScrollHandler | undefined) {
    this.end = end;
  }

  down(event: React.PointerEvent, readStart?: (event: React.PointerEvent) => Scroll | undefined) {
    if (event.pointerType === "mouse" || this.contacts.has(event.pointerId)) return;
    if (readStart) this.last = readStart(event) ?? this.last;
    const pointerId = event.pointerId;
    const contact: Contact = {
      id: pointerId,
      cross: this.horizontal ? event.clientY : event.clientX,
      along: this.horizontal ? event.clientX : event.clientY,
      delta: 0,
      min: this.horizontal ? event.clientX : event.clientY,
      max: this.horizontal ? event.clientX : event.clientY,
      axisLead: 0,
    };
    this.contacts.set(pointerId, contact);
    if (target !== "web") return;
    const owner = ownerDocumentOf(event.target) ?? ownerDocumentOf(event.currentTarget);
    if (!owner) return;
    // A pointer can lift outside the scroller without delivering pointerup to it.
    const onUp = (domEvent: Event) => {
      if ((domEvent as PointerEvent).pointerId === pointerId) this.up({ pointerId });
    };
    const onCancel = (domEvent: Event) => {
      if ((domEvent as PointerEvent).pointerId === pointerId) this.cancel({ pointerId });
    };
    owner.addEventListener("pointerup", onUp, true);
    owner.addEventListener("pointercancel", onCancel, true);
    // The browser cancels the pointer when it owns the pan. The original touch
    // target continues receiving the finger's movement and actual release.
    const releaseTouch =
      event.pointerType === "touch"
        ? getWebTouchTracker(owner).followPointer(
            {
              pointerId,
              target: event.target,
              clientX: event.clientX,
              clientY: event.clientY,
            },
            {
              onAttach: () => {
                if (this.contacts.get(pointerId) === contact && !contact.touchPhase) {
                  contact.touchPhase = "pending";
                }
              },
              onMove: (clientX, clientY) => {
                this.move({ pointerId, clientX, clientY });
              },
              onEnd: () => {
                this.finish({ pointerId });
              },
            },
          )
        : undefined;
    contact.release = (endedByPointerUp) => {
      owner.removeEventListener("pointerup", onUp, true);
      owner.removeEventListener("pointercancel", onCancel, true);
      releaseTouch?.(endedByPointerUp);
    };
  }
  move(event: Pick<Pointer, "pointerId" | "clientX" | "clientY">) {
    const contact = this.contacts.get(event.pointerId);
    if (!contact) return;
    const cross = this.horizontal ? event.clientY : event.clientX;
    const along = this.horizontal ? event.clientX : event.clientY;
    const delta = along - contact.along;
    // At a clamped edge the finger can reverse before the list moves at all.
    contact.axisLead += Math.abs(delta) - Math.abs(cross - contact.cross);
    contact.cross = cross;
    contact.along = along;
    contact.min = Math.min(contact.min, along);
    contact.max = Math.max(contact.max, along);
    if (delta !== 0) contact.delta = delta;
  }
  cancel = (event: Pick<Pointer, "pointerId">) => {
    const contact = this.contacts.get(event.pointerId);
    if (!contact) return;
    // Until the browser takes over, even a matching scroll may be a list anchor correction.
    if (contact.touchPhase) contact.touchPhase = "panning";
    else this.finishContact(event.pointerId, true);
  };
  programmaticScroll(run: () => void, readOffset: () => number | undefined, destination?: number) {
    if (this.active) return run();
    if (this.contacts.size === 0) {
      // The next pointer may land between the request and its first animation frame.
      this.smoothEnd = target === "web" ? destination : undefined;
      return run();
    }
    // Keep the contact so the same finger can still start a drag after the scroll.
    const beforeOffset = readOffset();
    this.resetContactMotion();
    this.programmaticTarget = undefined;
    this.smoothEnd = undefined;
    run();
    if (this.active || this.contacts.size === 0) return;
    const afterOffset = readOffset();
    if (
      afterOffset !== undefined &&
      beforeOffset !== undefined &&
      Math.abs(afterOffset - beforeOffset) > 0.5
    ) {
      this.programmaticTarget = afterOffset;
    } else if (
      beforeOffset !== undefined &&
      destination !== undefined &&
      destination !== beforeOffset
    ) {
      this.smoothEnd = destination;
    }
  }
  noteHostScroll(targetOffset: number) {
    if (this.active) return;
    this.resetContactMotion();
    this.smoothEnd = undefined;
    this.programmaticTarget = targetOffset;
  }
  private resetContactMotion() {
    for (const contact of this.contacts.values()) {
      contact.delta = 0;
      contact.min = contact.max = contact.along;
      contact.axisLead = 0;
    }
  }
  up = (event: Pick<Pointer, "pointerId">) => {
    if (!this.contacts.has(event.pointerId)) return;
    this.finishContact(event.pointerId, true);
  };
  finish = (event?: Pick<Pointer, "pointerId">) => {
    if (event) {
      this.finishContact(event.pointerId, false);
      return;
    }
    for (const pointerId of this.contacts.keys()) {
      this.finishContact(pointerId, false);
    }
    this.smoothEnd = undefined;
    this.programmaticTarget = undefined;
    if (this.active) {
      this.active = false;
      this.activeContactId = undefined;
      if (this.last) this.end?.(this.last);
    }
  };
  private finishContact(pointerId: number, endedByPointerUp: boolean) {
    const contact = this.contacts.get(pointerId);
    if (!contact) return;
    this.contacts.delete(pointerId);
    contact.release?.(endedByPointerUp);
    if (this.contacts.size === 0) {
      this.programmaticTarget = undefined;
    }
    if (this.active && this.activeContactId === pointerId) {
      this.active = false;
      this.activeContactId = undefined;
      if (this.last) this.end?.(this.last);
    }
  }
  scrolled(event: Scroll, begin?: ScrollHandler, hostAdjustment = false) {
    const previous = this.last;
    this.last = event;
    const axis = this.horizontal ? "x" : "y";
    const offset = event.nativeEvent.contentOffset[axis];
    const programmatic = this.programmaticTarget;
    this.programmaticTarget = undefined;
    if (this.active || !previous) return;
    if (this.smoothEnd !== undefined) {
      const prior = previous.nativeEvent.contentOffset[axis];
      const size = this.horizontal ? "width" : "height";
      const limit = Math.max(
        0,
        event.nativeEvent.contentSize[size] - event.nativeEvent.layoutMeasurement[size],
      );
      const end = Math.max(0, Math.min(this.smoothEnd, limit));
      const remaining = end - prior;
      const step = offset - prior;
      let interrupted = false;
      for (const contact of this.contacts.values()) {
        if (contact.touchPhase === "panning" || contact.max - contact.min > 4) {
          interrupted = true;
          break;
        }
      }
      // A gesture can interrupt a smooth scroll before the requested end.
      if (!interrupted && step * remaining >= 0 && Math.abs(step) <= Math.abs(remaining) + 1) {
        if (Math.abs(end - offset) < 1) this.smoothEnd = undefined;
        this.resetContactMotion();
        return;
      }
      this.smoothEnd = undefined;
    }
    if (this.contacts.size === 0) return;
    if (hostAdjustment) {
      this.resetContactMotion();
      return;
    }
    if (programmatic !== undefined && Math.abs(offset - programmatic) <= 2) {
      return;
    }
    const baseline = programmatic ?? previous.nativeEvent.contentOffset[axis];
    const delta = offset - baseline;
    let driver: Contact | undefined;
    let driverPanning = false;
    let driverTravel = -1;
    let sawDirectionMatch = false;
    for (const contact of this.contacts.values()) {
      if (contact.delta * delta >= 0) continue;
      // Once the browser owns the pan, the moving scroll view decides the axis.
      if (contact.touchPhase !== "panning" && contact.axisLead <= 0) continue;
      sawDirectionMatch = true;
      // Before the browser confirms a touch pan via pointercancel (and for pen or pointer-only
      // contacts), a 1:1 direct-manipulation scroll cannot exceed the pointer's own travel.
      const travel = delta > 0 ? contact.max - contact.along : contact.along - contact.min;
      if (contact.touchPhase !== "panning" && Math.abs(delta) > travel + 1) {
        continue;
      }
      const panning = contact.touchPhase === "panning";
      if (
        !driver ||
        (panning && !driverPanning) ||
        (panning === driverPanning && travel >= driverTravel)
      ) {
        driver = contact;
        driverPanning = panning;
        driverTravel = travel;
      }
    }
    if (driver) {
      this.active = true;
      this.activeContactId = driver.id;
      begin?.(previous);
    } else if (sawDirectionMatch) {
      this.resetContactMotion();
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe touchstart before pointerdown (WebKit) and keep passive listeners ref-counted
  useLayoutEffect(() => {
    if (!gesture || target !== "web" || typeof document === "undefined") return undefined;
    return getWebTouchTracker(document).retain();
  }, [gesture]);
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
          gesture.up(event);
        },
        onPointerCancel: gesture.cancel,
      }
    : dismiss?.pointer;
  return { gesture, pointer };
}
