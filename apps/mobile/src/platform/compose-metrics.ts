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

/**
 * The shadow Android draws under a surface with an elevation, as `box-shadow`. Its light hangs over the
 * middle of the screen's upper edge (ThreadedRenderer.setLightCenter, Skia's SkDrawShadowInfo.h), so a
 * shadow falls further down the lower its surface stands. `middle`: the middle of the surface on the screen.
 */
export function elevationShadow(
  elevation: number,
  middle: number,
  screen: { readonly width: number; readonly height: number },
): string {
  const light = (500 * (Math.min(screen.width, screen.height) / 450 + 2)) / 3;
  const ratio = elevation / (light - elevation);
  const px = (value: number) => `${Math.round(value * 10) / 10}px`;
  return (
    `0px ${px(middle * ratio)} ${px(800 * ratio)} 0px rgba(0, 0, 0, 0.19), ` +
    `0px 0px ${px(elevation / 2)} 0px rgba(0, 0, 0, 0.039)`
  );
}

/** How wide a dialog may get: Android's own limit on a phone, Material's on a larger screen. */
export const dialogWidth = (window: { readonly width: number; readonly height: number }): number =>
  Math.min(window.width, Math.min(window.width, window.height) >= 600 ? 560 : 320);

/** The part of a menu's width that it grows from: the middle of what it shares with its control. */
export function menuOrigin(
  anchor: { readonly x: number; readonly width: number },
  left: number,
  width: number,
): number {
  const right = left + width;
  if (left >= anchor.x + anchor.width) return 0;
  if (right <= anchor.x) return 1;
  const middle = (Math.max(anchor.x, left) + Math.min(anchor.x + anchor.width, right)) / 2;
  return (middle - left) / width;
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
