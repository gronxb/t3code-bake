import { View, type ViewProps } from "@bake-native/react";
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
} from "react";
import { panDecision, velocityOf, type PanConfig, type PointerSample } from "./pan-recognizer";
import { PinchTracker } from "./pinch-recognizer";
import { PressClaim, PressClaimContext } from "./press-claim";
import { box } from "./box";

export const GestureHandlerRootView = (props: ViewProps) => (
  <View {...props} className={box(props.className)} />
);

export const PointerType = { TOUCH: 0, STYLUS: 1, MOUSE: 2, KEY: 3, OTHER: 4 } as const;
const POINTER_TYPES: Readonly<Record<string, number>> = {
  touch: PointerType.TOUCH,
  pen: PointerType.STYLUS,
  mouse: PointerType.MOUSE,
};

export interface PanEvent {
  readonly translationX: number;
  readonly translationY: number;
  readonly velocityX: number;
  readonly velocityY: number;
  readonly pointerType: number;
  readonly canceled: boolean;
}
/** The focal point is in the view's own coordinates. */
export interface PinchEvent {
  readonly focalX: number;
  readonly focalY: number;
  readonly scale: number;
  readonly numberOfPointers: number;
}
type Callback<Event> = (event: Event, success: boolean) => void;
interface GestureManager {
  /** Gives the gesture up until the pointers are lifted. */
  fail(): void;
}
type TouchCallback = (event: { readonly numberOfTouches: number }, manager: GestureManager) => void;

interface GestureConfig<Event = PanEvent> extends PanConfig {
  readonly kind: "pan" | "tap" | "hover" | "native" | "pinch";
  readonly enabled?: boolean;
  /** Milliseconds a pointer must rest before a drag starts. */
  readonly hold?: number;
  /** Runs for every pointer that is pressed. */
  readonly onTouchesDown?: TouchCallback;
  readonly onBegin?: Callback<Event>;
  readonly onStart?: Callback<Event>;
  readonly onUpdate?: Callback<Event>;
  readonly onEnd?: Callback<Event>;
  readonly onFinalize?: Callback<Event>;
}

type Range = number | readonly [number, number];

class GestureBuilder<Event = PanEvent> {
  constructor(readonly config: GestureConfig<Event>) {}
  private with(change: Partial<GestureConfig<Event>>) {
    return new GestureBuilder<Event>({ ...this.config, ...change });
  }
  enabled = (enabled: boolean) => this.with({ enabled });
  minDistance = (minDistance: number) => this.with({ minDistance });
  activeOffsetX = (activeOffsetX: Range) => this.with({ activeOffsetX });
  activeOffsetY = (activeOffsetY: Range) => this.with({ activeOffsetY });
  failOffsetX = (failOffsetX: Range) => this.with({ failOffsetX });
  failOffsetY = (failOffsetY: Range) => this.with({ failOffsetY });
  activateAfterLongPress = (hold: number) => this.with({ hold });
  onTouchesDown = (onTouchesDown: TouchCallback) => this.with({ onTouchesDown });
  onBegin = (onBegin: Callback<Event>) => this.with({ onBegin });
  onStart = (onStart: Callback<Event>) => this.with({ onStart });
  onUpdate = (onUpdate: Callback<Event>) => this.with({ onUpdate });
  onEnd = (onEnd: Callback<Event>) => this.with({ onEnd });
  onFinalize = (onFinalize: Callback<Event>) => this.with({ onFinalize });
  // True here without a setting: one thread, and a captured pointer reports outside its view too.
  runOnJS = (_value: boolean) => this;
  shouldCancelWhenOutside = (_value: false) => this;
  manualActivation = (_value: boolean) => this;
  cancelsTouchesInView = (_value: false) => this;
}

interface GestureSet {
  readonly gestures: ReadonlyArray<GestureBuilder>;
  readonly pinch?: GestureBuilder<PinchEvent>;
}
export type AnyGesture = GestureBuilder | GestureSet;

export const Gesture = {
  Pan: () => new GestureBuilder({ kind: "pan" }),
  Tap: () => new GestureBuilder({ kind: "tap" }),
  Hover: () => new GestureBuilder({ kind: "hover" }),
  /** The first gesture that starts wins. */
  Exclusive: (...gestures: ReadonlyArray<GestureBuilder>): GestureSet => ({ gestures }),
  /** Two or more fingers. It runs beside a drag, so it is given with one: see `Simultaneous`. */
  Pinch: () => new GestureBuilder<PinchEvent>({ kind: "pinch" }),
  Simultaneous: (pinch: GestureBuilder<PinchEvent>, pan: GestureBuilder): GestureSet => ({
    gestures: [pan],
    pinch,
  }),
};

export function usePanGesture(
  config: PanConfig & {
    readonly enabled?: boolean;
    readonly onBegin?: (event: PanEvent) => void;
    readonly onUpdate?: (event: PanEvent) => void;
    readonly onDeactivate?: (event: PanEvent) => void;
    readonly onFinalize?: (event: PanEvent) => void;
  },
): GestureBuilder {
  const { onDeactivate, ...rest } = config;
  return new GestureBuilder({ kind: "pan", ...rest, onEnd: onDeactivate });
}

/** The scroll view's own gesture: the host already runs it, so nothing is added. */
export function useNativeGesture(): AnyGesture {
  const [gesture] = useState(() => new GestureBuilder({ kind: "native" }));
  return gesture;
}

type PointerEvent = Parameters<NonNullable<ViewProps["onPointerDown"]>>[0];

interface PointerEventLike {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly clientX: number;
  readonly clientY: number;
  readonly currentTarget: {
    setPointerCapture?(id: number): void;
    getBoundingClientRect(): { readonly left: number; readonly top: number };
  };
}

interface Press {
  readonly id: number;
  start: PointerSample;
  readonly target: PointerEventLike["currentTarget"];
  readonly pointerType: number;
  readonly pan?: GestureConfig;
  tap?: GestureConfig;
  samples: Array<PointerSample>;
  state: "waiting" | "dragging" | "failed";
  timer?: ReturnType<typeof setTimeout>;
}

const TAP_SLOP = 10;

const describePress = (press: Press, canceled = false): PanEvent => {
  const last = press.samples.at(-1)!;
  const velocity = velocityOf(press.samples);
  return {
    translationX: last.x - press.start.x,
    translationY: last.y - press.start.y,
    velocityX: velocity.x,
    velocityY: velocity.y,
    pointerType: press.pointerType,
    canceled,
  };
};

/** Runs `gesture` on its child's pointer events. The child's own handlers still run, first. */
export function GestureDetector(props: {
  readonly gesture: AnyGesture;
  readonly children: ReactElement<ViewProps, ComponentType<ViewProps>>;
}) {
  const press = useRef<Press | null>(null);
  const outer = useContext(PressClaimContext);
  const [claim] = useState(() => new PressClaim(outer));
  const [fingers] = useState(() => new PinchTracker());
  const origin = useRef({ left: 0, top: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a view that is gone must not start a drag
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  const list = "gestures" in props.gesture ? props.gesture.gestures : [props.gesture];
  const active = (kind: GestureConfig["kind"]) =>
    list.find(({ config }) => config.kind === kind && config.enabled !== false)?.config;
  const pan = active("pan");
  const tap = active("tap");
  const hover = active("hover");
  const pinched = "gestures" in props.gesture ? props.gesture.pinch?.config : undefined;
  const pinch = pinched?.enabled === false ? undefined : pinched;

  const begin = (current: Press) => {
    current.state = "dragging";
    claim.take();
    // A drag counts from where it was recognized, so nothing jumps by the way that took.
    current.start = current.samples.at(-1)!;
    current.target.setPointerCapture?.(current.id);
    current.pan?.onStart?.(describePress(current), true);
  };

  const describePinch = (): PinchEvent => {
    const { x, y, ...rest } = fingers.describe();
    return { focalX: x - origin.current.left, focalY: y - origin.current.top, ...rest };
  };

  const failPan = (current: Press) => {
    const dragged = current.state === "dragging";
    current.state = "failed";
    clearTimeout(current.timer);
    if (dragged) current.pan?.onEnd?.(describePress(current, true), false);
  };

  const touchDown = (current: Press) =>
    current.pan?.onTouchesDown?.(
      { numberOfTouches: Math.max(1, fingers.ids.length) },
      { fail: () => failPan(current) },
    );

  const down = (event: PointerEventLike) => {
    if (pinch) fingers.down(event.pointerId, { x: event.clientX, y: event.clientY });
    if (press.current) {
      if (press.current.state !== "failed") touchDown(press.current);
      return;
    }
    claim.drop();
    const start = { x: event.clientX, y: event.clientY, time: performance.now() };
    const current: Press = {
      id: event.pointerId,
      start,
      target: event.currentTarget,
      pointerType: POINTER_TYPES[event.pointerType] ?? PointerType.OTHER,
      pan,
      tap,
      samples: [start],
      state: "waiting",
    };
    press.current = current;
    touchDown(current);
    if (current.state === "failed") return;
    pan?.onBegin?.(describePress(current), true);
    if (pan?.hold !== undefined) {
      current.timer = setTimeout(() => {
        if (current.state === "waiting") begin(current);
      }, pan.hold);
    } else if (pan && panDecision(0, 0, pan) === "start") begin(current);
  };

  const movePinch = (event: PointerEventLike) => {
    const step = fingers.move(event.pointerId, { x: event.clientX, y: event.clientY });
    if (step === "start") {
      origin.current = event.currentTarget.getBoundingClientRect();
      for (const id of fingers.ids) event.currentTarget.setPointerCapture?.(id);
      if (press.current) press.current.tap = undefined;
      claim.take();
      pinch?.onStart?.(describePinch(), true);
    } else if (step === "update") pinch?.onUpdate?.(describePinch(), true);
  };

  const move = (event: PointerEventLike) => {
    movePinch(event);
    const current = press.current;
    if (current?.id !== event.pointerId || current.state === "failed") return;
    const x = event.clientX - current.start.x;
    const y = event.clientY - current.start.y;
    current.samples = [
      ...current.samples.slice(-15),
      { x: event.clientX, y: event.clientY, time: performance.now() },
    ];
    if (current.state === "waiting" && current.pan) {
      // Before the hold is over a moved finger scrolls the list instead.
      const decision =
        current.pan.hold === undefined
          ? panDecision(x, y, current.pan)
          : Math.hypot(x, y) > TAP_SLOP
            ? "fail"
            : "wait";
      if (decision === "fail") {
        current.state = "failed";
        clearTimeout(current.timer);
      } else if (decision === "start") begin(current);
    }
    if (current.state === "dragging") current.pan?.onUpdate?.(describePress(current), true);
  };

  const finishPinch = (event: PointerEventLike, canceled: boolean) => {
    const last = fingers.active ? describePinch() : null;
    if (!fingers.up(event.pointerId) || !last) return;
    pinch?.onEnd?.(last, !canceled);
    pinch?.onFinalize?.(last, !canceled);
  };

  const finish = (event: PointerEventLike, canceled: boolean) => {
    finishPinch(event, canceled);
    const current = press.current;
    if (current?.id !== event.pointerId) return;
    const other = fingers.pointer;
    if (other && !canceled && current.state === "dragging") {
      // The finger that stays goes on with the drag, from where the drag is.
      const { translationX, translationY } = describePress(current);
      const time = performance.now();
      press.current = {
        ...current,
        id: other.id,
        start: { x: other.x - translationX, y: other.y - translationY, time },
        samples: [{ x: other.x, y: other.y, time }],
      };
      return;
    }
    press.current = null;
    claim.release();
    clearTimeout(current.timer);
    const result = describePress(current, canceled);
    const dragged = current.state === "dragging";
    if (dragged) current.pan?.onEnd?.(result, !canceled);
    current.pan?.onFinalize?.(result, dragged && !canceled);
    if (dragged || canceled || !current.tap) return;
    if (Math.hypot(result.translationX, result.translationY) <= TAP_SLOP)
      current.tap.onEnd?.(result, true);
  };

  const at = (event: PointerEventLike): PanEvent => ({
    translationX: 0,
    translationY: 0,
    velocityX: 0,
    velocityY: 0,
    pointerType: POINTER_TYPES[event.pointerType] ?? PointerType.OTHER,
    canceled: false,
  });

  // An element and not `cloneElement`: React Compiler takes a call for one that runs the handlers.
  const { type: Child, key, props: own } = props.children;
  return (
    <PressClaimContext value={claim}>
      <Child
        key={key ?? undefined}
        {...own}
        {...((pan || tap || pinch) && {
          onPointerDown: (event: PointerEvent) => {
            own.onPointerDown?.(event);
            down(event);
          },
          onPointerMove: (event: PointerEvent) => {
            own.onPointerMove?.(event);
            move(event);
          },
          onPointerUp: (event: PointerEvent) => {
            own.onPointerUp?.(event);
            finish(event, false);
          },
          onPointerCancel: (event: PointerEvent) => {
            own.onPointerCancel?.(event);
            finish(event, true);
          },
        })}
        {...(hover && {
          onPointerEnter: (event: PointerEvent) => {
            own.onPointerEnter?.(event);
            hover.onBegin?.(at(event), true);
          },
          onPointerLeave: (event: PointerEvent) => {
            own.onPointerLeave?.(event);
            hover.onFinalize?.(at(event), true);
          },
        })}
      />
    </PressClaimContext>
  );
}
