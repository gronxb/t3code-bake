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

type TouchPhaseEvent = "touchmove" | "touchend" | "touchcancel";
interface TouchLike {
  readonly identifier: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly target?: EventTarget | null;
}
type TouchSubscriber = (type: TouchPhaseEvent, touch: TouchLike) => void;

interface LiveTouch {
  readonly identifier: number;
  readonly target: EventTarget | null;
  clientX: number;
  clientY: number;
  ended: boolean;
  readonly subscribers: Set<TouchSubscriber>;
  readonly dispose: () => void;
}

function ownerDocumentOf(target: EventTarget | null | undefined): Document | undefined {
  if (!target || typeof target !== "object") return undefined;
  if ("nodeType" in target) {
    const node = target as Node;
    return node.nodeType === 9 ? (node as Document) : (node.ownerDocument ?? undefined);
  }
  return undefined;
}

function targetRelation(
  touchTarget: EventTarget | null,
  pointerTarget: EventTarget | null,
  container: EventTarget | null,
): number {
  if (!touchTarget || !pointerTarget) return 0;
  if (touchTarget === pointerTarget) return 2;
  if (typeof Node !== "undefined" && touchTarget instanceof Node && pointerTarget instanceof Node) {
    if (pointerTarget.contains(touchTarget) || touchTarget.contains(pointerTarget)) return 2;
    if (container instanceof Node && container.contains(touchTarget)) return 1;
  }
  return 0;
}

/**
 * Tracks active touches from the capture phase of `document` so `touchstart` is observed whether
 * it precedes `pointerdown` (WebKit) or follows it (Chromium/Firefox), and attaches follow-up
 * listeners directly to the original touch target so detached elements still deliver `touchend`.
 */
class DocumentTouchTracker {
  private refs = 0;
  private readonly live = new Map<number, LiveTouch>();
  private readonly waiters = new Set<(touch: LiveTouch) => boolean>();

  constructor(private readonly doc: Document) {}

  retain(): () => void {
    if (this.refs++ === 0) {
      this.doc.addEventListener("touchstart", this.onTouchStart, { capture: true, passive: true });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.refs > 0) return;
      this.doc.removeEventListener("touchstart", this.onTouchStart, true);
      for (const entry of this.live.values()) entry.dispose();
      this.waiters.clear();
    };
  }

  private readonly onTouchStart = (event: Event) => {
    const { changedTouches } = event as TouchEvent;
    if (!changedTouches) return;
    for (let i = 0; i < changedTouches.length; i++) {
      const touch = changedTouches[i] as TouchLike;
      const touchTarget = touch.target ?? event.target;
      this.live.get(touch.identifier)?.dispose();
      const entry = this.trackTouch(touch, touchTarget);
      this.live.set(touch.identifier, entry);
      for (const waiter of this.waiters) {
        if (waiter(entry)) this.waiters.delete(waiter);
      }
    }
  };

  private trackTouch(initial: TouchLike, touchTarget: EventTarget | null): LiveTouch {
    const subscribers = new Set<TouchSubscriber>();
    let lastEvent: Event | undefined;
    const directTarget =
      touchTarget &&
      touchTarget !== this.doc &&
      typeof (touchTarget as EventTarget).addEventListener === "function"
        ? touchTarget
        : undefined;

    const entry: LiveTouch = {
      identifier: initial.identifier,
      target: touchTarget,
      clientX: initial.clientX,
      clientY: initial.clientY,
      ended: false,
      subscribers,
      dispose: () => {
        if (entry.ended) return;
        entry.ended = true;
        this.doc.removeEventListener("touchmove", onEvent, true);
        this.doc.removeEventListener("touchend", onEvent, true);
        this.doc.removeEventListener("touchcancel", onEvent, true);
        if (directTarget) {
          directTarget.removeEventListener("touchmove", onEvent);
          directTarget.removeEventListener("touchend", onEvent);
          directTarget.removeEventListener("touchcancel", onEvent);
        }
        if (this.live.get(initial.identifier) === entry) this.live.delete(initial.identifier);
      },
    };

    const onEvent = (event: Event) => {
      if (event === lastEvent) return;
      const { changedTouches } = event as TouchEvent;
      if (!changedTouches) return;
      for (let i = 0; i < changedTouches.length; i++) {
        const touch = changedTouches[i] as TouchLike;
        if (touch.identifier !== initial.identifier) continue;
        lastEvent = event;
        entry.clientX = touch.clientX;
        entry.clientY = touch.clientY;
        const type = event.type as TouchPhaseEvent;
        if (type !== "touchmove") entry.dispose();
        for (const notify of subscribers) notify(type, touch);
        return;
      }
    };

    this.doc.addEventListener("touchmove", onEvent, { capture: true, passive: true });
    this.doc.addEventListener("touchend", onEvent, true);
    this.doc.addEventListener("touchcancel", onEvent, true);
    if (directTarget) {
      directTarget.addEventListener("touchmove", onEvent, { passive: true });
      directTarget.addEventListener("touchend", onEvent);
      directTarget.addEventListener("touchcancel", onEvent);
    }
    return entry;
  }

  findMatching(
    pointerTarget: EventTarget | null,
    container: EventTarget | null,
    clientX: number,
    clientY: number,
  ): LiveTouch | undefined {
    let best: LiveTouch | undefined;
    let bestRank = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const entry of this.live.values()) {
      if (entry.ended) continue;
      const rank = targetRelation(entry.target, pointerTarget, container);
      if (rank === 0) continue;
      const distance = Math.abs(entry.clientX - clientX) + Math.abs(entry.clientY - clientY);
      if (rank > bestRank || (rank === bestRank && distance <= bestDistance)) {
        best = entry;
        bestRank = rank;
        bestDistance = distance;
      }
    }
    return best;
  }

  watchTouchStart(match: (touch: LiveTouch) => boolean): () => void {
    this.waiters.add(match);
    return () => {
      this.waiters.delete(match);
    };
  }
}

const touchTrackers = new WeakMap<Document, DocumentTouchTracker>();

function getTouchTracker(doc: Document): DocumentTouchTracker {
  let tracker = touchTrackers.get(doc);
  if (!tracker) {
    tracker = new DocumentTouchTracker(doc);
    touchTrackers.set(doc, tracker);
  }
  return tracker;
}

/**
 * Report only a pointer movement with a matching scroll before release or cancellation.
 */
export class ListDrag {
  constructor(private readonly horizontal = false) {}
  private contact?: {
    id: number;
    cross: number;
    along: number;
    delta: number;
    travel: number;
    axisLead: number;
  };
  private active = false;
  private releaseContact?: (() => void) | undefined;
  private touchPhase?: "pending" | "panning";
  private trackedTouch?: LiveTouch;
  private programmaticTarget?: number;
  private last?: Scroll;
  private end: ScrollHandler | undefined;

  get hasContact(): boolean {
    return this.contact !== undefined;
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
    if (this.contact || event.pointerType === "mouse") return;
    if (!this.last && readStart) this.last = readStart(event);
    this.contact = {
      id: event.pointerId,
      cross: this.horizontal ? event.clientY : event.clientX,
      along: this.horizontal ? event.clientX : event.clientY,
      delta: 0,
      travel: 0,
      axisLead: 0,
    };
    if (target !== "web") return;
    const owner = ownerDocumentOf(event.target) ?? ownerDocumentOf(event.currentTarget);
    if (!owner) return;
    // A pointer can lift outside the scroller without delivering pointerup to it.
    owner.addEventListener("pointerup", this.up, true);
    owner.addEventListener("pointercancel", this.cancel, true);
    let releaseTouch: (() => void) | undefined;
    if (event.pointerType === "touch") {
      releaseTouch = this.followTouch(owner, event);
    }
    this.releaseContact = () => {
      owner.removeEventListener("pointerup", this.up, true);
      owner.removeEventListener("pointercancel", this.cancel, true);
      releaseTouch?.();
    };
  }
  // The browser cancels the pointer when it owns the pan. The original touch
  // target continues receiving the finger's movement and actual release.
  private followTouch(owner: Document, event: React.PointerEvent): () => void {
    const tracker = getTouchTracker(owner);
    const releaseTracker = tracker.retain();
    const pointerId = event.pointerId;
    let unsubTouch: (() => void) | undefined;
    let unsubWaiter: (() => void) | undefined;

    const attach = (touch: LiveTouch) => {
      if (this.contact?.id !== pointerId || this.trackedTouch) return;
      this.trackedTouch = touch;
      this.touchPhase = "pending";
      const onTouch: TouchSubscriber = (type, item) => {
        if (type === "touchmove") {
          this.move({ pointerId, clientX: item.clientX, clientY: item.clientY });
        } else {
          this.finish({ pointerId });
        }
      };
      touch.subscribers.add(onTouch);
      unsubTouch = () => {
        touch.subscribers.delete(onTouch);
      };
    };

    const existing = tracker.findMatching(
      event.target,
      event.currentTarget,
      event.clientX,
      event.clientY,
    );
    if (existing) {
      attach(existing);
    } else {
      unsubWaiter = tracker.watchTouchStart((touch) => {
        if (targetRelation(touch.target, event.target, event.currentTarget) === 0) return false;
        attach(touch);
        return true;
      });
    }

    return () => {
      unsubWaiter?.();
      unsubTouch?.();
      releaseTracker();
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
    if (contact.axisLead <= 0) {
      contact.delta = 0;
      contact.travel = 0;
    } else if (delta !== 0) {
      contact.travel = contact.delta * delta > 0 ? contact.travel + delta : delta;
      contact.delta = delta;
    }
  }
  cancel = (event: Pick<Pointer, "pointerId">) => {
    if (event.pointerId !== this.contact?.id) return;
    // Until the browser takes over, even a matching scroll may be a list anchor correction.
    if (this.touchPhase) this.touchPhase = "panning";
    else this.finish(event);
  };
  programmaticScroll(run: () => void, readOffset: () => number | undefined) {
    const contact = this.contact;
    if (!contact || this.active) return run();
    // Keep the contact so the same finger can still start a drag after the scroll.
    const beforeOffset = readOffset();
    this.resetContactMotion();
    this.programmaticTarget = undefined;
    run();
    if (this.active || this.contact !== contact) return;
    const afterOffset = readOffset();
    if (
      afterOffset !== undefined &&
      beforeOffset !== undefined &&
      Math.abs(afterOffset - beforeOffset) > 0.5
    ) {
      this.programmaticTarget = afterOffset;
    }
  }
  noteHostScroll(targetOffset: number) {
    if (this.active) return;
    this.resetContactMotion();
    this.programmaticTarget = targetOffset;
  }
  private resetContactMotion() {
    if (!this.contact) return;
    this.contact.delta = 0;
    this.contact.travel = 0;
    this.contact.axisLead = 0;
  }
  up = (event: Pick<Pointer, "pointerId">) => {
    if (event.pointerId !== this.contact?.id) return;
    // A pointerup means the browser did not hand the touch off to a pan; dispose the
    // tracked touch entry so a synthetic pointerup without touchend cannot leave it live.
    this.trackedTouch?.dispose();
    this.finish(event);
  };
  finish = (event?: Pick<Pointer, "pointerId">) => {
    if (event && event.pointerId !== this.contact?.id) return;
    this.releaseContact?.();
    this.releaseContact = undefined;
    this.trackedTouch = undefined;
    this.touchPhase = undefined;
    this.programmaticTarget = undefined;
    this.contact = undefined;
    if (this.active && this.last) {
      this.active = false;
      this.end?.(this.last);
    }
  };
  scrolled(event: Scroll, begin?: ScrollHandler, hostAdjustment = false) {
    const previous = this.last;
    this.last = event;
    const axis = this.horizontal ? "x" : "y";
    const offset = event.nativeEvent.contentOffset[axis];
    const programmatic = this.programmaticTarget;
    this.programmaticTarget = undefined;
    if (this.active || !this.contact || !previous) return;
    if (hostAdjustment) {
      this.resetContactMotion();
      return;
    }
    if (programmatic !== undefined && Math.abs(offset - programmatic) <= 2) {
      return;
    }
    const baseline = programmatic ?? previous.nativeEvent.contentOffset[axis];
    const delta = offset - baseline;
    if (this.contact.delta * delta < 0) {
      // Before the browser confirms a touch pan via pointercancel (and for pen or pointer-only
      // contacts), a 1:1 direct-manipulation scroll cannot exceed the pointer's own travel.
      if (this.touchPhase !== "panning" && Math.abs(delta) > Math.abs(this.contact.travel) + 1) {
        this.resetContactMotion();
        return;
      }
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe touchstart before pointerdown (WebKit) and keep passive listeners ref-counted
  useLayoutEffect(() => {
    if (!gesture || target !== "web" || typeof document === "undefined") return undefined;
    return getTouchTracker(document).retain();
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
