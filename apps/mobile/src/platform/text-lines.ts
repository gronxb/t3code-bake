import type { LayoutChangeEvent } from "@bake-native/react";

/**
 * How many lines a text with one line height has.
 * Engine gap (#1170): a text does not tell its lines, so they are counted from its height.
 */
export const textLineCount = (event: LayoutChangeEvent, lineHeight: number): number =>
  Math.max(1, Math.round(event.nativeEvent.layout.height / lineHeight));
