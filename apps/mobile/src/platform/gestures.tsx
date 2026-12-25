import { View, type ViewProps } from "@bake-native/react";
import { useEffect, useRef, useState, type ComponentType, type ReactElement } from "react";

import { Dynamic } from "./Dynamic";
import { panDecision, velocityOf, type PanConfig, type PointerSample } from "./pan-recognizer";

export const GestureHandlerRootView = (props: ViewProps) => <View {...props} />;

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
type Callback = (event: PanEvent, success: boolean) => void;

interface GestureConfig extends PanConfig {
  readonly kind: "pan" | "tap" | "hover" | "native";
  readonly enabled?: boolean;
  /** Milliseconds a pointer must rest before a drag starts. */
  readonly hold?: number;
  readonly onBegin?: Callback;
  readonly onStart?: Callback;
  readonly onUpdate?: Callback;
  readonly onEnd?: Callback;
  readonly onFinalize?: Callback;
}

type Range = number | readonly [number, number];

class GestureBuilder {
  constructor(readonly config: GestureConfig) {}
  private with(change: Partial<GestureConfig>) {
    return new GestureBuilder({ ...this.config, ...change });
  }
  enabled = (enabled: boolean) => this.with({ enabled });
  minDistance = (minDistance: number) => this.with({ minDistance });
  activeOffsetX = (activeOffsetX: Range) => this.with({ activeOffsetX });
  activeOffsetY = (activeOffsetY: Range) => this.with({ activeOffsetY });
  failOffsetX = (failOffsetX: Range) => this.with({ failOffsetX });
  failOffsetY = (failOffsetY: Range) => this.with({ failOffsetY });
  activateAfterLongPress = (hold: number) => this.with({ hold });
  onBegin = (onBegin: Callback) => this.with({ onBegin });
  onStart = (onStart: Callback) => this.with({ onStart });
  onUpdate = (onUpdate: Callback) => this.with({ onUpdate });
  onEnd = (onEnd: Callback) => this.with({ onEnd });
  onFinalize = (onFinalize: Callback) => this.with({ onFinalize });
  // True here without a setting: one thread, and a captured pointer reports outside its view too.
  runOnJS = (_value: boolean) => this;
  shouldCancelWhenOutside = (_value: false) => this;
  manualActivation = (_value: boolean) => this;
  cancelsTouchesInView = (_value: false) => this;
}

export type AnyGesture = GestureBuilder | { readonly gestures: ReadonlyArray<GestureBuilder> };

// Missing, so its user (ZoomableImagePressable) does not compile yet: Pinch and Simultaneous.
export const Gesture = {
  Pan: () => new GestureBuilder({ kind: "pan" }),
  Tap: () => new GestureBuilder({ kind: "tap" }),
  Hover: () => new GestureBuilder({ kind: "hover" }),
  /** The first gesture that starts wins. */
  Exclusive: (...gestures: ReadonlyArray<GestureBuilder>) => ({ gestures }),
};

export function usePanGesture(
  config: PanConfig & {
    readonly onBegin?: (event: PanEvent) => void;
    readonly onUpdate?: (event: PanEvent) => void;
    readonly onDeactivate?: (event: PanEvent) => void;
  },
): AnyGesture {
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
  readonly currentTarget: { setPointerCapture?(id: number): void };
}

interface Press {
  readonly id: number;
  readonly start: PointerSample;
  readonly target: PointerEventLike["currentTarget"];
  readonly pointerType: number;
  readonly pan?: GestureConfig;
  readonly tap?: GestureConfig;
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a view that is gone must not start a drag
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  const list = "gestures" in props.gesture ? props.gesture.gestures : [props.gesture];
  const active = (kind: GestureConfig["kind"]) =>
    list.find(({ config }) => config.kind === kind && config.enabled !== false)?.config;
  const pan = active("pan");
  const tap = active("tap");
  const hover = active("hover");

  const begin = (current: Press) => {
    current.state = "dragging";
    current.target.setPointerCapture?.(current.id);
    current.pan?.onStart?.(describePress(current), true);
  };

  const down = (event: PointerEventLike) => {
    if (press.current) return;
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
    pan?.onBegin?.(describePress(current), true);
    if (pan?.hold !== undefined) {
      current.timer = setTimeout(() => {
        if (current.state === "waiting") begin(current);
      }, pan.hold);
    } else if (pan && panDecision(0, 0, pan) === "start") begin(current);
  };

  const move = (event: PointerEventLike) => {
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

  const finish = (event: PointerEventLike, canceled: boolean) => {
    const current = press.current;
    if (current?.id !== event.pointerId) return;
    press.current = null;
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
    <Dynamic
      as={Child}
      key={key ?? undefined}
      {...own}
      {...((pan || tap) && {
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
  );
}
