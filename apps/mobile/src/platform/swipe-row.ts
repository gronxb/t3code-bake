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
    wanted > 0 ? [limits.left, limits.overshootLeft] : [limits.right, limits.overshootRight];
  const distance = Math.abs(wanted);
  if (distance <= width) return wanted;
  if (width === 0 || !overshoot) return width === 0 ? 0 : Math.sign(wanted) * width;
  return Math.sign(wanted) * (width + (distance - width) / limits.friction);
}

const TOSS_SECONDS = 0.05;

/** Where a row goes that rests open to the `side` of 1 (right) or -1 (left), or closed (0). */
export function swipeEnd(
  drag: { readonly translationX: number; readonly velocityX: number },
  side: number,
  limits: Limits & {
    readonly friction: number;
    readonly leftThreshold: number;
    readonly rightThreshold: number;
  },
): number {
  const moved = (drag.translationX + TOSS_SECONDS * drag.velocityX) / limits.friction;
  if (side > 0) return moved > -limits.leftThreshold ? limits.left : 0;
  if (side < 0) return moved < limits.rightThreshold ? -limits.right : 0;
  if (moved > limits.leftThreshold) return limits.left;
  return moved < -limits.rightThreshold ? -limits.right : 0;
}
