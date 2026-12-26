import {
  Image as HostImage,
  transform,
  type LayoutChangeEvent,
  type LayoutRectangle,
  type ViewRef,
  StyleSheet,
} from "@bake-native/react";
import {
  createContext,
  createElement,
  use,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type Ref,
} from "react";

import {
  cssTransform,
  Easing,
  hostClock,
  interpolate,
  isAnimation,
  makeMutable,
  watch,
  withTiming,
  type SharedValue,
  type TimingConfig,
} from "./motion-values";
import { ScrollView as HostScrollView, Text as HostText, View as HostView } from "./views";
import type { NativeScrollEvent, NativeSyntheticEvent } from "./react-native-gaps";

export {
  clamp,
  cubicBezier,
  Easing,
  interpolate,
  makeMutable,
  springTiming,
  withTiming,
} from "./motion-values";
export type { SharedValue } from "./motion-values";
export type DerivedValue<T> = Omit<SharedValue<T>, "set">;

export const ReduceMotion = { System: "system", Always: "always", Never: "never" } as const;
export const Extrapolation = { CLAMP: "clamp", EXTEND: "extend", IDENTITY: "identity" } as const;

// BakeNative runs the app's code on one thread, so there is no other thread to change to.
export const runOnJS =
  <Args extends Array<any>>(call: (...args: Args) => unknown) =>
  (...args: Args): void =>
    void call(...args);
export const runOnUI = runOnJS;

export const cancelAnimation = (value: SharedValue<any>): void => value.stop();

export function useSharedValue<T>(initial: T): SharedValue<T> {
  const [value] = useState(() => makeMutable(initial));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a view that is gone must not keep an animation frame running
  useEffect(() => () => value.stop(), [value]);
  return value;
}

export function useAnimatedReaction<T>(
  prepare: () => T,
  react: (next: T, previous: T | null) => void,
  deps?: ReadonlyArray<unknown>,
): void {
  const previous = useRef<T | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows shared values, which change outside React
  useEffect(() => {
    const notify = (next: T) => {
      const last = previous.current;
      previous.current = next;
      react(next, last);
    };
    const { initial, stop } = watch(prepare, notify);
    notify(initial);
    return stop;
  }, deps);
}

export function useDerivedValue<T>(
  compute: () => T,
  deps?: ReadonlyArray<unknown>,
): DerivedValue<T> {
  const [value] = useState(() => makeMutable(compute()));
  useAnimatedReaction(compute, (next) => value.set(() => next), deps);
  return value;
}

export function useReducedMotion(): boolean {
  return hostClock.reducedMotion();
}

type Style = Record<string, any>;

/** A style that shared values drive. An Animated view follows it without a render of its owner. */
class AnimatedStyle {
  private static created = 0;
  readonly id = (AnimatedStyle.created += 1);
  current: Style = {};
  private compute: () => Style = () => ({});
  private readonly animated = new Map<string, { target: unknown; value: SharedValue<any> }>();
  private readonly listeners = new Set<() => void>();
  private stop: (() => void) | null = null;

  /** Called in render: takes the newest closure, so its captured props count at once. */
  update(compute: () => Style): void {
    this.compute = compute;
    this.current = this.settle(compute());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    this.follow();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size > 0) return;
      this.stop?.();
      this.stop = null;
      for (const { value } of this.animated.values()) value.stop();
    };
  }

  /** Reads again with the newest closure and tells the views when the result differs. */
  follow(): void {
    this.stop?.();
    const { initial, stop } = watch(
      () => this.settle(this.compute()),
      (next) => this.publish(next),
    );
    this.stop = stop;
    this.publish(initial);
  }

  get followed(): boolean {
    return this.listeners.size > 0;
  }

  private publish(next: Style): void {
    this.current = next;
    for (const listener of this.listeners) listener();
  }

  /** Replaces each `withTiming()` in the style by where that animation is now. */
  private settle(style: Style): Style {
    const at = (key: string, wanted: unknown): unknown => {
      const known = this.animated.get(key);
      if (!isAnimation(wanted)) {
        if (known) known.value.set(() => wanted);
        else if (typeof wanted === "number")
          this.animated.set(key, { target: wanted, value: makeMutable<unknown>(wanted) });
        if (known) known.target = wanted;
        return wanted;
      }
      if (!known) {
        const value = makeMutable<unknown>(wanted.toValue);
        this.animated.set(key, { target: wanted.toValue, value });
        return value.value;
      }
      if (known.target !== wanted.toValue) {
        known.target = wanted.toValue;
        known.value.value = wanted;
      }
      return known.value.value;
    };
    return Object.fromEntries(
      Object.entries(style).map(([key, value]) => [
        key,
        key === "transform" && Array.isArray(value)
          ? value.map((step: Style, index) =>
              Object.fromEntries(
                Object.entries(step).map(([name, amount]) => [
                  name,
                  at(`transform.${index}.${name}`, amount),
                ]),
              ),
            )
          : at(key, value),
      ]),
    );
  }
}

export function useAnimatedStyle(compute: () => Style, _deps?: ReadonlyArray<unknown>): any {
  const [style] = useState(() => new AnimatedStyle());
  style.update(compute);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the new closure may read other shared values
  useLayoutEffect(() => {
    if (style.followed) style.follow();
  });
  return style;
}

interface Entry {
  readonly timing: TimingConfig;
  readonly offsetY: number;
}

/** `FadeIn.duration(180).delay(80)`: each call gives a new description. */
class LayoutAnimation implements Entry {
  constructor(
    readonly offsetY: number,
    readonly timing: TimingConfig = {},
  ) {}
  private with(timing: TimingConfig) {
    return new LayoutAnimation(this.offsetY, { ...this.timing, ...timing });
  }
  duration = (duration: number) => this.with({ duration });
  delay = (delay: number) => this.with({ delay });
  easing = (easing: TimingConfig["easing"]) => this.with({ easing });
  reduceMotion = (reduceMotion: TimingConfig["reduceMotion"]) => this.with({ reduceMotion });
}

export interface EntryAnimationsValues {
  readonly targetOriginX: number;
  readonly targetOriginY: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
}
export interface LayoutAnimationsValues extends EntryAnimationsValues {
  readonly currentOriginX: number;
  readonly currentOriginY: number;
  readonly currentWidth: number;
  readonly currentHeight: number;
}
interface LayoutAnimationResult {
  readonly initialValues: Style;
  readonly animations: Style;
  readonly callback?: (finished: boolean) => void;
}
export type EntryAnimationFunction = (values: EntryAnimationsValues) => LayoutAnimationResult;
export type LayoutAnimationFunction = (values: LayoutAnimationsValues) => LayoutAnimationResult;

type Measured = LayoutRectangle | null;
/** A ref to an Animated view that also keeps where the view was last laid out. */
export interface AnimatedRef<T> {
  current: T | null;
  layout: Measured;
}
export function useAnimatedRef<T = ViewRef>(): AnimatedRef<any> & { readonly __view?: T } {
  const [ref] = useState(() => ({ current: null, layout: null }));
  return ref;
}
/**
 * The view's place in its parent, or null before its first layout. The size is the one of now: the
 * layout events of one change come one after another, so a second view's last event can be older.
 */
export function measure(ref: AnimatedRef<ViewRef>): Measured {
  let now = ref.layout;
  // The host answers before the call returns.
  ref.current?.measureInWindow((_x, _y, width, height) => {
    if (now) now = { ...now, width, height };
  });
  return now;
}

export const useAnimatedScrollHandler =
  (handler: (event: NativeScrollEvent) => void) =>
  (event: NativeSyntheticEvent<NativeScrollEvent>): void =>
    handler(event.nativeEvent);

export const FadeIn = new LayoutAnimation(0);
export const FadeInDown = new LayoutAnimation(25);
export const FadeOut = new LayoutAnimation(0);
export const LinearTransition = new LayoutAnimation(0);

function flatten(style: unknown, into: Style, animated: Set<AnimatedStyle>): Style {
  if (Array.isArray(style)) for (const part of style) flatten(part, into, animated);
  else if (style instanceof AnimatedStyle) {
    animated.add(style);
    Object.assign(into, style.current);
  } else if (style) Object.assign(into, StyleSheet.flatten(style as Style));
  return into;
}

/** The transform as numbers, or null when a step has a unit that only a style can hold. */
function directTransform(steps: ReadonlyArray<Style>) {
  const result = transform();
  for (const step of steps) {
    for (const [name, amount] of Object.entries(step)) {
      if (name === "rotate" && /^-?[\d.e-]+deg$/.test(String(amount)))
        result.rotate(Number.parseFloat(amount));
      else if (typeof amount !== "number") return null;
      else if (name === "translateX") result.translate(amount, 0);
      else if (name === "translateY") result.translate(0, amount);
      else if (name === "scale") result.scale(amount);
      else if (name === "scaleX") result.scale(amount, 1);
      else if (name === "scaleY") result.scale(1, amount);
      else return null;
    }
  }
  return result;
}

const sameLayout = (left: Style, right: Style) => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  keys.delete("opacity");
  keys.delete("transform");
  return [...keys].every((key) => Object.is(left[key], right[key]));
};

/** Set by `Leaving` around its element. `over` is there once the element is on its way out. */
export const LeavingContext = createContext<{ readonly over: (() => void) | null } | null>(null);

interface MotionProps {
  readonly style?: unknown;
  readonly entering?: LayoutAnimation | EntryAnimationFunction;
  /** Drawn inside a `Leaving` only. */
  // Engine gap (#1170): elsewhere a view that goes, such as a row, is gone at once.
  readonly exiting?: LayoutAnimation;
  // Engine gap (#1170): a moved row jumps, nothing tells its new place before the frame is drawn.
  readonly layout?: LayoutAnimation | LayoutAnimationFunction;
  readonly ref?: Ref<any>;
}

export function createAnimatedComponent<Component extends ComponentType<any>>(
  component: Component,
): (props: Omit<ComponentProps<Component>, keyof MotionProps> & MotionProps) => ReactElement {
  return function AnimatedComponent({
    style,
    entering,
    exiting,
    layout: _layout,
    ref,
    onLayout,
    ...props
  }: any) {
    const [, render] = useReducer((count: number) => count + 1, 0);
    const view = useRef<ViewRef | null>(null);
    const [entry] = useState(() =>
      typeof entering === "function"
        ? {
            offsetY: 0,
            timing: {},
            progress: makeMutable(0),
            start: entering as EntryAnimationFunction,
          }
        : entering
          ? { ...entering, progress: makeMutable(0), start: null }
          : null,
    );
    // How far a function's entrance still has to go, once the view's place is known.
    const [travel] = useState(() => makeMutable(0));
    const entered = useRef(false);
    // The outermost animated view of a `Leaving` leaves for all that is in it.
    const leaving = use(LeavingContext);
    const over = leaving?.over;
    const isLeaving = Boolean(over);
    const [presence] = useState(() => makeMutable(1));
    const animated = new Set<AnimatedStyle>();
    const resolve = (): Style => {
      const next = flatten(style, {}, animated);
      if (presence.value !== 1) next.opacity = (next.opacity ?? 1) * presence.value;
      const progress = entry?.progress.value ?? 1;
      if (entry?.start && progress === 1 && travel.value !== 0)
        return { ...next, transform: [...(next.transform ?? []), { translateY: travel.value }] };
      if (!entry || progress === 1) return next;
      return {
        ...next,
        opacity: (next.opacity ?? 1) * progress,
        transform: [
          ...(next.transform ?? []),
          { translateY: interpolate(progress, [0, 1], [entry.offsetY, 0]) },
        ],
      };
    };
    const drawn = resolve();

    // Opacity and transform go straight to the view, without a render. Everything else renders.
    const latest = useRef({ drawn, resolve, over });
    const paint = (next: Style): boolean => {
      const target = view.current;
      const move = directTransform(next.transform ?? []);
      if (!target?.setOpacity || !move) return false;
      target.setOpacity(next.opacity ?? 1);
      target.setTransform(move);
      return true;
    };
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a render does not see what was painted directly since the last one
    useLayoutEffect(() => {
      latest.current = { drawn, resolve, over };
      if (animated.size > 0 || entry || isLeaving) paint(drawn);
    });

    // One key, because the number of sources may change and an effect needs a fixed list.
    const sources = [...animated];
    const sourceKey = sources.map((source) => source.id).join();
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows shared values, which change outside React
    useEffect(() => {
      const change = () => {
        const next = latest.current.resolve();
        if (!sameLayout(next, latest.current.drawn) || !paint(next)) render();
      };
      const stops = sources.map((source) => source.subscribe(change));
      if (entry) stops.push(entry.progress.subscribe(change), travel.subscribe(change));
      if (isLeaving) stops.push(presence.subscribe(change));
      return () => {
        for (const stop of stops) stop();
      };
    }, [entry, isLeaving, sourceKey]);

    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the way out once, when `Leaving` says so
    useEffect(() => {
      if (!isLeaving) return;
      const end = () => latest.current.over?.();
      if (!exiting) return end();
      presence.set(
        withTiming(0, exiting.timing, (finished) => {
          if (finished) end();
        }),
      );
      return () => presence.stop();
    }, [isLeaving]);

    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the entrance once, when the view is there
    useEffect(() => {
      if (!entry || entry.start) return;
      entry.progress.set(withTiming(1, entry.timing));
      return () => entry.progress.stop();
    }, [entry]);

    const attach = (instance: ViewRef | null) => {
      view.current = instance;
      if (typeof ref === "function") return ref(instance);
      else if (ref) ref.current = instance;
    };
    const place = (event: LayoutChangeEvent) => {
      const { x, y, width, height } = event.nativeEvent.layout;
      if (ref && typeof ref === "object" && "layout" in ref) ref.layout = event.nativeEvent.layout;
      if (entry?.start && !entered.current) {
        entered.current = true;
        const { initialValues, animations, callback } = entry.start({
          targetOriginX: x,
          targetOriginY: y,
          targetWidth: width,
          targetHeight: height,
        });
        travel.set((initialValues.originY ?? y) - y);
        entry.progress.set(1);
        const { config } = (isAnimation(animations.originY) ? animations.originY : {}) as {
          config?: TimingConfig;
        };
        travel.set(withTiming(0, config, (finished) => callback?.(finished ?? false)));
      }
      onLayout?.(event);
    };
    const placed = onLayout || entry?.start || (ref && typeof ref === "object" && "layout" in ref);
    const element = createElement(component, {
      ...props,
      ...(isLeaving ? { pointerEvents: "none" } : null),
      ...(placed ? { onLayout: place } : null),
      ref: attach,
      style: Array.isArray(drawn.transform)
        ? { ...drawn, transform: cssTransform(drawn.transform) }
        : drawn,
    } as any);
    return leaving ? createElement(LeavingContext, { value: null }, element) : element;
  };
}

const Animated = {
  View: createAnimatedComponent(HostView),
  Text: createAnimatedComponent(HostText),
  Image: createAnimatedComponent(HostImage),
  ScrollView: createAnimatedComponent(HostScrollView),
  createAnimatedComponent,
};

export default Animated;
