import type { ViewStyle } from "@bake-native/react";

const LEAST_TARGET = 48;

/**
 * Material keeps 48 points free for a control that is smaller, and draws it in the middle of them.
 * A size that the screen gives is not made larger.
 */
export function interactiveMargin(style: ViewStyle): ViewStyle | undefined {
  const { height, width, minHeight, minWidth } = style;
  const room = (size: unknown, least: unknown) =>
    typeof size === "string" ? 0 : Math.max(0, LEAST_TARGET - Number(size ?? least ?? 0)) / 2;
  // A control as wide as its content is wider than its height in every use here.
  const marginVertical = room(height, minHeight);
  const marginHorizontal = typeof width === "number" ? room(width, minWidth) : 0;
  return marginVertical || marginHorizontal ? { marginVertical, marginHorizontal } : undefined;
}

const TRACK_CORNER = 8;
/** Half a thumb and the gap beside it. */
const THUMB_ROOM = 8;

/** The dots on a slider's track, one per step and one at the end, without those at the thumb. */
export function sliderTicks(slider: {
  readonly width: number;
  readonly steps: number;
  readonly fraction: number;
}): ReadonlyArray<{ readonly center: number; readonly active: boolean }> {
  const { width, steps, fraction } = slider;
  if (width <= 2 * TRACK_CORNER) return [];
  const at = (part: number) => TRACK_CORNER + (width - 2 * TRACK_CORNER) * part;
  const thumb = fraction <= 0 ? 0 : fraction >= 1 ? width : at(fraction);
  const parts = steps > 0 ? Array.from({ length: steps + 2 }, (_, i) => i / (steps + 1)) : [1];
  return parts
    .map(at)
    .filter((center) => Math.abs(center - thumb) > THUMB_ROOM)
    .map((center) => ({ center, active: center < thumb }));
}
