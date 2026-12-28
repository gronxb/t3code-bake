type TouchPhaseEvent = "touchmove" | "touchend" | "touchcancel";

interface TouchLike {
  readonly identifier: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly target?: EventTarget | null;
}

interface PointerLikeEvent extends Event {
  readonly pointerId?: number;
  readonly pointerType?: string;
  readonly clientX?: number;
  readonly clientY?: number;
}

interface ContainableNode extends EventTarget {
  readonly nodeType: number;
  readonly isConnected?: boolean;
  contains(other: EventTarget | null): boolean;
}

export interface TouchSubscription {
  readonly onAttach?: () => void;
  readonly onMove: (clientX: number, clientY: number) => void;
  readonly onEnd: () => void;
}

export interface TouchPointerSpec {
  readonly pointerId: number;
  readonly target: EventTarget | null;
  readonly clientX: number;
  readonly clientY: number;
}

interface LiveTouch {
  readonly identifier: number;
  readonly target: EventTarget | null;
  clientX: number;
  clientY: number;
  ended: boolean;
  ownerPointerId: number | undefined;
  readonly subscribers: Set<TouchSubscription>;
  readonly dispose: () => void;
}

interface PendingPointer {
  readonly pointerId: number;
  readonly target: EventTarget | null;
  readonly clientX: number;
  readonly clientY: number;
  readonly subscribers: Set<TouchSubscription>;
}

const MAX_PAIR_DISTANCE = 16;

export function ownerDocumentOf(target: EventTarget | null | undefined): Document | undefined {
  if (!target || typeof target !== "object") return undefined;
  if ("nodeType" in target) {
    const node = target as Node;
    return node.nodeType === 9 ? (node as Document) : (node.ownerDocument ?? undefined);
  }
  return undefined;
}

function isContainableNode(value: EventTarget | null): value is ContainableNode {
  if (!value || typeof value !== "object") return false;
  if (typeof Node !== "undefined") return value instanceof Node;
  return "nodeType" in value && typeof (value as Partial<ContainableNode>).contains === "function";
}

function coordinateDistance(ax: number, ay: number, bx: number, by: number): number {
  const dx = Number.isFinite(ax) && Number.isFinite(bx) ? Math.abs(ax - bx) : 0;
  const dy = Number.isFinite(ay) && Number.isFinite(by) ? Math.abs(ay - by) : 0;
  return dx + dy;
}

function pairMatchRank(
  touchTarget: EventTarget | null,
  touchX: number,
  touchY: number,
  pointerTarget: EventTarget | null,
  pointerX: number,
  pointerY: number,
): number {
  const distance = coordinateDistance(touchX, touchY, pointerX, pointerY);
  if (distance > MAX_PAIR_DISTANCE) return 0;
  if (touchTarget && pointerTarget) {
    if (touchTarget === pointerTarget) return 2;
    if (isContainableNode(touchTarget) && isContainableNode(pointerTarget)) {
      if (pointerTarget.contains(touchTarget) || touchTarget.contains(pointerTarget)) return 1;
      if (touchTarget.isConnected === false && distance <= 2) return 1;
    }
  }
  return 0;
}

/**
 * Tracks active touches from document capture and pairs each `touch.identifier` 1:1 with its
 * owning `pointerId` in both `touchstart`-first (WebKit) and `pointerdown`-first (Chromium/Firefox)
 * event orders, while listening on the original touch target so detached nodes still emit `touchend`.
 */
export class WebTouchTracker {
  private refs = 0;
  private readonly live = new Map<number, LiveTouch>();
  private readonly pointerToTouch = new Map<number, LiveTouch>();
  private readonly pendingPointers = new Map<number, PendingPointer>();

  constructor(private readonly doc: Document) {}

  retain(): () => void {
    if (this.refs++ === 0) {
      this.doc.addEventListener("touchstart", this.onTouchStart, { capture: true, passive: true });
      this.doc.addEventListener("pointerdown", this.onPointerDown, {
        capture: true,
        passive: true,
      });
      this.doc.addEventListener("pointerup", this.onPointerUp, { capture: true, passive: true });
      this.doc.addEventListener("pointercancel", this.onPointerCancel, {
        capture: true,
        passive: true,
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.refs > 0) return;
      this.doc.removeEventListener("touchstart", this.onTouchStart, true);
      this.doc.removeEventListener("pointerdown", this.onPointerDown, true);
      this.doc.removeEventListener("pointerup", this.onPointerUp, true);
      this.doc.removeEventListener("pointercancel", this.onPointerCancel, true);
      for (const entry of Array.from(this.live.values())) entry.dispose();
      this.live.clear();
      this.pointerToTouch.clear();
      this.pendingPointers.clear();
    };
  }

  followPointer(
    spec: TouchPointerSpec,
    subscription: TouchSubscription,
  ): (endedByPointerUp?: boolean) => void {
    const releaseTracker = this.retain();
    this.registerPointer(spec.pointerId, spec.target, spec.clientX, spec.clientY);

    const bound = this.pointerToTouch.get(spec.pointerId);
    if (bound && !bound.ended) {
      bound.subscribers.add(subscription);
      subscription.onAttach?.();
    } else {
      const pending = this.pendingPointers.get(spec.pointerId);
      pending?.subscribers.add(subscription);
    }

    let released = false;
    return (endedByPointerUp = false) => {
      if (released) return;
      released = true;
      const pending = this.pendingPointers.get(spec.pointerId);
      if (pending) {
        pending.subscribers.delete(subscription);
        if (endedByPointerUp && pending.subscribers.size === 0) {
          this.pendingPointers.delete(spec.pointerId);
        }
      }
      const touch = this.pointerToTouch.get(spec.pointerId);
      if (touch) {
        touch.subscribers.delete(subscription);
        if (endedByPointerUp && touch.subscribers.size === 0) {
          touch.dispose();
        }
      }
      releaseTracker();
    };
  }

  private readonly onPointerDown = (event: Event) => {
    const pointer = event as PointerLikeEvent;
    if (pointer.pointerType !== "touch" || typeof pointer.pointerId !== "number") return;
    this.registerPointer(
      pointer.pointerId,
      event.target,
      pointer.clientX ?? Number.NaN,
      pointer.clientY ?? Number.NaN,
    );
  };

  private readonly onPointerUp = (event: Event) => {
    const pointer = event as PointerLikeEvent;
    if (pointer.pointerType !== "touch" || typeof pointer.pointerId !== "number") return;
    const pending = this.pendingPointers.get(pointer.pointerId);
    if (pending && pending.subscribers.size === 0) {
      this.pendingPointers.delete(pointer.pointerId);
    }
    const touch = this.pointerToTouch.get(pointer.pointerId);
    if (touch && touch.subscribers.size === 0) {
      touch.dispose();
    }
  };

  private readonly onPointerCancel = (event: Event) => {
    const pointer = event as PointerLikeEvent;
    if (pointer.pointerType !== "touch" || typeof pointer.pointerId !== "number") return;
    // Only clear an unpaired pointer; a bound touch stays live until touchend/touchcancel.
    if (!this.pointerToTouch.has(pointer.pointerId)) {
      this.pendingPointers.delete(pointer.pointerId);
    }
  };

  private readonly onTouchStart = (event: Event) => {
    const { changedTouches } = event as TouchEvent;
    if (!changedTouches) return;
    for (let i = 0; i < changedTouches.length; i++) {
      const touch = changedTouches[i] as TouchLike;
      const touchTarget = touch.target ?? event.target;
      this.live.get(touch.identifier)?.dispose();
      const entry = this.trackTouch(touch, touchTarget);
      this.live.set(touch.identifier, entry);

      const pending = this.findMatchingPendingPointer(touchTarget, touch.clientX, touch.clientY);
      if (pending) {
        this.pendingPointers.delete(pending.pointerId);
        this.bind(pending.pointerId, entry);
        for (const subscriber of Array.from(pending.subscribers)) {
          if (entry.ended) break;
          entry.subscribers.add(subscriber);
          subscriber.onAttach?.();
        }
      }
    }
  };

  private registerPointer(
    pointerId: number,
    pointerTarget: EventTarget | null,
    clientX: number,
    clientY: number,
  ) {
    if (this.pointerToTouch.has(pointerId) || this.pendingPointers.has(pointerId)) return;
    const existing = this.findMatchingUnboundTouch(pointerTarget, clientX, clientY);
    if (existing) {
      this.bind(pointerId, existing);
      return;
    }
    this.pendingPointers.set(pointerId, {
      pointerId,
      target: pointerTarget,
      clientX,
      clientY,
      subscribers: new Set(),
    });
  }

  private bind(pointerId: number, entry: LiveTouch) {
    entry.ownerPointerId = pointerId;
    this.pointerToTouch.set(pointerId, entry);
  }

  private findMatchingUnboundTouch(
    pointerTarget: EventTarget | null,
    clientX: number,
    clientY: number,
  ): LiveTouch | undefined {
    let best: LiveTouch | undefined;
    let bestRank = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const entry of this.live.values()) {
      if (entry.ended || entry.ownerPointerId !== undefined) continue;
      const rank = pairMatchRank(
        entry.target,
        entry.clientX,
        entry.clientY,
        pointerTarget,
        clientX,
        clientY,
      );
      if (rank === 0) continue;
      const distance = coordinateDistance(entry.clientX, entry.clientY, clientX, clientY);
      if (rank > bestRank || (rank === bestRank && distance <= bestDistance)) {
        best = entry;
        bestRank = rank;
        bestDistance = distance;
      }
    }
    return best;
  }

  private findMatchingPendingPointer(
    touchTarget: EventTarget | null,
    clientX: number,
    clientY: number,
  ): PendingPointer | undefined {
    let best: PendingPointer | undefined;
    let bestRank = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const pending of this.pendingPointers.values()) {
      const rank = pairMatchRank(
        touchTarget,
        clientX,
        clientY,
        pending.target,
        pending.clientX,
        pending.clientY,
      );
      if (rank === 0) continue;
      const distance = coordinateDistance(clientX, clientY, pending.clientX, pending.clientY);
      if (rank > bestRank || (rank === bestRank && distance <= bestDistance)) {
        best = pending;
        bestRank = rank;
        bestDistance = distance;
      }
    }
    return best;
  }

  private trackTouch(initial: TouchLike, touchTarget: EventTarget | null): LiveTouch {
    const subscribers = new Set<TouchSubscription>();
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
      ownerPointerId: undefined,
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
        if (this.live.get(initial.identifier) === entry) {
          this.live.delete(initial.identifier);
        }
        if (
          entry.ownerPointerId !== undefined &&
          this.pointerToTouch.get(entry.ownerPointerId) === entry
        ) {
          this.pointerToTouch.delete(entry.ownerPointerId);
        }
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
        for (const subscriber of Array.from(subscribers)) {
          if (type === "touchmove") subscriber.onMove(touch.clientX, touch.clientY);
          else subscriber.onEnd();
        }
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
}

const touchTrackers = new WeakMap<Document, WebTouchTracker>();

export function getWebTouchTracker(doc: Document): WebTouchTracker {
  let tracker = touchTrackers.get(doc);
  if (!tracker) {
    tracker = new WebTouchTracker(doc);
    touchTrackers.set(doc, tracker);
  }
  return tracker;
}
