// Values that change over time, without a renderer: a value, the animations that drive it, and
// the record of which values a function read. The clock is a parameter, so tests need no frames.

type EasingFunction = (progress: number) => number;

const bezierAt = (a: number, b: number, t: number) =>
  3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;

/** CSS `cubic-bezier(x1, y1, x2, y2)`; x rises with t, so halving the range finds it. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFunction {
  return (x) => {
    if (x <= 0 || x >= 1) return Math.min(1, Math.max(0, x));
    let low = 0;
    let high = 1;
    for (let step = 0; step < 24; step += 1) {
      const middle = (low + high) / 2;
      if (bezierAt(x1, x2, middle) < x) low = middle;
      else high = middle;
    }
    return bezierAt(y1, y2, (low + high) / 2);
  };
}

export const Easing = {
  linear: (t: number) => t,
  quad: (t: number) => t * t,
  cubic: (t: number) => t ** 3,
  in: (ease: EasingFunction) => ease,
  out:
    (ease: EasingFunction): EasingFunction =>
    (t) =>
      1 - ease(1 - t),
  inOut:
    (ease: EasingFunction): EasingFunction =>
    (t) =>
      t < 0.5 ? ease(t * 2) / 2 : 1 - ease((1 - t) * 2) / 2,
  bezier: cubicBezier,
};

/**
 * Compose's springs as a timing: the same way from start to end, cut where the rest cannot be seen.
 * `damping` is Compose's damping ratio, at most 1.
 */
export function springTiming(
  stiffness: number,
  damping: number,
): Required<Pick<TimingConfig, "duration" | "easing">> {
  const frequency = Math.sqrt(stiffness);
  const decay = damping * frequency;
  const swing = frequency * Math.sqrt(1 - damping * damping);
  const seconds = 8 / decay;
  return {
    duration: seconds * 1000,
    easing: (progress) => {
      const t = progress * seconds;
      const wave =
        swing === 0 ? 1 + decay * t : Math.cos(swing * t) + (decay / swing) * Math.sin(swing * t);
      return 1 - Math.exp(-decay * t) * wave;
    },
  };
}

export interface SpringConfig {
  readonly mass?: number;
  readonly damping?: number;
  readonly stiffness?: number;
  /** px per second at the start. One that leads away from the target counts as none. */
  readonly velocity?: number;
  /** Always true here: the spring ends where it first reaches its target. */
  readonly overshootClamping?: boolean;
}

/** Reanimated's spring over `distance` as a timing. From critical damping on it is the critical one. */
export function clampedSpring(
  distance: number,
  { mass = 2, damping = 1000, stiffness = 700, velocity = 0 }: SpringConfig,
): Required<Pick<TimingConfig, "duration" | "easing">> {
  const frequency = Math.sqrt(stiffness / mass);
  const ratio = Math.min(1, damping / (2 * Math.sqrt(stiffness * mass)));
  const decay = ratio * frequency;
  const swing = frequency * Math.sqrt(1 - ratio * ratio);
  const push = decay - Math.max(0, distance === 0 ? 0 : velocity / distance);
  const seconds =
    swing > 0 ? Math.atan2(swing, -push) / swing : push < 0 ? -1 / push : 12 / frequency;
  return {
    duration: seconds * 1000,
    easing: (progress) => {
      const t = progress * seconds;
      const wave =
        swing > 0 ? Math.cos(swing * t) + (push / swing) * Math.sin(swing * t) : 1 + push * t;
      return 1 - Math.exp(-decay * t) * wave;
    },
  };
}

export interface TimingConfig {
  readonly duration?: number;
  readonly delay?: number;
  readonly easing?: EasingFunction;
  readonly reduceMotion?: "system" | "always" | "never";
}

export interface Animation {
  readonly animation: "timing";
  readonly toValue: unknown;
  /** A spring's time depends on the way it has to go. */
  readonly config: TimingConfig | ((distance: number) => TimingConfig);
  readonly callback?: (finished: boolean) => void;
}

export interface MotionClock {
  now(): number;
  /** Runs `step` at the next frame; the result cancels it. */
  frame(step: () => void): () => void;
  reducedMotion(): boolean;
}

export const hostClock: MotionClock = {
  now: () => performance.now(),
  frame(step) {
    const id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  },
  reducedMotion: () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
};

export const isAnimation = (value: unknown): value is Animation =>
  typeof value === "object" && value !== null && "animation" in value;

/** Returns T, as upstream's library does: `value.set(withTiming(1))` reads as the value it reaches. */
export function withTiming<T>(
  toValue: T,
  config: TimingConfig = {},
  callback?: (finished?: boolean) => void,
): T {
  return { animation: "timing", toValue, config, callback } satisfies Animation as T;
}

/** `withSpring` of upstream's library, for the springs that stop at their target. */
export const withClampedSpring = (
  toValue: number,
  config: SpringConfig,
  callback?: (finished?: boolean) => void,
): number =>
  ({
    animation: "timing",
    toValue,
    config: (distance) => clampedSpring(distance, config),
    callback,
  }) satisfies Animation as unknown as number;

export interface SharedValue<T> {
  value: T;
  get(): T;
  set(next: T | ((current: T) => T)): void;
  subscribe(listener: () => void): () => void;
  /** Stops a running animation where it is. */
  stop(): void;
}

let reads: Set<SharedValue<any>> | null = null;

/** Runs `compute` and tells which shared values it read. */
export function collectReads<T>(compute: () => T): {
  readonly result: T;
  readonly values: ReadonlySet<SharedValue<unknown>>;
} {
  const outer = reads;
  const values = (reads = new Set());
  try {
    return { result: compute(), values };
  } finally {
    reads = outer;
  }
}

export function makeMutable<T>(initial: T, clock: MotionClock = hostClock): SharedValue<T> {
  let current = initial;
  let cancel: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const assign = (next: T) => {
    if (Object.is(next, current)) return;
    current = next;
    for (const listener of [...listeners]) listener();
  };

  const run = ({ toValue, config, callback }: Animation) => {
    const from = current;
    const timing =
      typeof config === "function" ? config((toValue as number) - (from as number)) : config;
    const { duration = 300, delay = 0, easing = Easing.inOut(Easing.quad) } = timing;
    const reduced =
      timing.reduceMotion === "always" ||
      (timing.reduceMotion !== "never" && clock.reducedMotion());
    if (reduced || typeof from !== "number" || typeof toValue !== "number" || from === toValue) {
      assign(toValue as T);
      callback?.(true);
      return;
    }
    const start = clock.now() + delay;
    let cancelFrame: () => void;
    const stop = () => {
      cancelFrame();
      callback?.(false);
    };
    const step = () => {
      const progress = duration > 0 ? (clock.now() - start) / duration : 1;
      if (progress < 1) {
        cancelFrame = clock.frame(step);
        if (progress > 0) assign((from + (toValue - from) * easing(progress)) as T);
        return;
      }
      cancel = null;
      assign(toValue as T);
      callback?.(true);
    };
    cancelFrame = clock.frame(step);
    cancel = stop;
  };

  const shared: SharedValue<T> = {
    get value() {
      reads?.add(shared);
      return current;
    },
    set value(next) {
      shared.stop();
      if (isAnimation(next)) run(next);
      else assign(next);
    },
    get: () => shared.value,
    set(next) {
      shared.value = typeof next === "function" ? (next as (current: T) => T)(current) : next;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      const running = cancel;
      cancel = null;
      running?.();
    },
  };
  return shared;
}

/** Calls `onChange` when a value that `compute` read changes; each run records its reads anew. */
export function watch<T>(
  compute: () => T,
  onChange: (result: T) => void,
): {
  readonly initial: T;
  readonly stop: () => void;
} {
  let release: Array<() => void> = [];
  const run = () => {
    for (const stop of release) stop();
    const { result, values } = collectReads(compute);
    release = [...values].map((value) => value.subscribe(() => onChange(run())));
    return result;
  };
  return {
    initial: run(),
    stop: () => {
      for (const stop of release) stop();
      release = [];
    },
  };
}

export type Extrapolation = "clamp" | "extend" | "identity";

export function interpolate(
  value: number,
  input: ReadonlyArray<number>,
  output: ReadonlyArray<number>,
  extrapolate: Extrapolation = "extend",
): number {
  const outside = value < input[0]! || value > input.at(-1)!;
  if (outside && extrapolate === "identity") return value;
  const x = extrapolate === "clamp" ? Math.min(input.at(-1)!, Math.max(input[0]!, value)) : value;
  let index = 1;
  while (index < input.length - 1 && x > input[index]!) index += 1;
  const [x0, x1] = [input[index - 1]!, input[index]!];
  const [y0, y1] = [output[index - 1]!, output[index]!];
  return x1 === x0 ? y1 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
}

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Upstream writes a transform as a list of steps; a style takes the CSS text of it. */
export const cssTransform = (steps: ReadonlyArray<Readonly<Record<string, unknown>>>): string =>
  steps
    .flatMap((step) => Object.entries(step))
    .map(
      ([name, amount]) =>
        `${name}(${typeof amount === "number" && name.startsWith("translate") ? `${amount}px` : String(amount)})`,
    )
    .join(" ") || "none";
