// When a pressed pointer becomes a drag, without a renderer or a clock of its own.

export interface PanConfig {
  readonly minDistance?: number;
  readonly activeOffsetX?: number | readonly [number, number];
  readonly activeOffsetY?: number | readonly [number, number];
  readonly failOffsetX?: number | readonly [number, number];
  readonly failOffsetY?: number | readonly [number, number];
}

const outside = (value: number, range: number | readonly [number, number] | undefined) => {
  if (range === undefined) return false;
  if (typeof range === "number") return range < 0 ? value < range : value > range;
  return value < range[0] || value > range[1];
};

/** What a pointer that moved by (x, y) since it was pressed means for the drag. */
export function panDecision(x: number, y: number, config: PanConfig): "wait" | "start" | "fail" {
  if (outside(x, config.failOffsetX) || outside(y, config.failOffsetY)) return "fail";
  if (outside(x, config.activeOffsetX) || outside(y, config.activeOffsetY)) return "start";
  const hasOffset = config.activeOffsetX !== undefined || config.activeOffsetY !== undefined;
  const distance = config.minDistance ?? (hasOffset ? Infinity : 10);
  return Math.hypot(x, y) >= distance ? "start" : "wait";
}

export interface PointerSample {
  readonly x: number;
  readonly y: number;
  readonly time: number;
}

/** Speed in px per second over the samples of the last 100 ms. */
export function velocityOf(samples: ReadonlyArray<PointerSample>): { x: number; y: number } {
  const last = samples.at(-1);
  const first = last && samples.find((sample) => last.time - sample.time <= 100);
  const seconds = last && first ? (last.time - first.time) / 1000 : 0;
  if (!last || !first || seconds === 0) return { x: 0, y: 0 };
  return { x: (last.x - first.x) / seconds, y: (last.y - first.y) / seconds };
}
