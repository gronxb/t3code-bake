interface Limits {
  /** Widths of the actions that a drag to the right (`left`) and to the left (`right`) uncovers. */
  readonly left: number;
  readonly right: number;
}

/** Where a dragged row stands. Past its actions it goes on slower, or not at all. */
export function swipeOffset(
  wanted: number,
  limits: Limits & {
    readonly overshootLeft: boolean;
    readonly overshootRight: boolean;
    readonly friction: number;
  },
): number {
  const [width, overshoot] =
    wanted > 0
      ? [limits.left, limits.overshootLeft]
      : [limits.right, limits.overshootRight];
  const distance = Math.abs(wanted);
  if (distance <= width) return wanted;
  if (width === 0 || !overshoot) return width === 0 ? 0 : Math.sign(wanted) * width;
  return Math.sign(wanted) * (width + (distance - width) / limits.friction);
}

const TOSS_SECONDS = 0.05;

/** Where a row goes when it is let go: open to one side, or closed. */
export function swipeEnd(
  offset: number,
  from: number,
  velocity: number,
  limits: Limits & { readonly leftThreshold: number; readonly rightThreshold: number },
): number {
  const aim = offset + velocity * TOSS_SECONDS;
  if (from > 0) return aim > limits.left / 2 ? limits.left : 0;
  if (from < 0) return aim < -limits.right / 2 ? -limits.right : 0;
  if (limits.left > 0 && aim > limits.leftThreshold) return limits.left;
  if (limits.right > 0 && aim < -limits.rightThreshold) return -limits.right;
  return 0;
}
