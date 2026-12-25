import type { ViewStyle } from "@bake-native/react";

import { I18nManager } from "./react-native-gaps";

/** One layout rule of a Material control. `fill`, `scroll` and `rotate` are read by the control. */
export interface Modifier {
  readonly style?: ViewStyle;
  readonly label?: string;
  readonly testID?: string;
  readonly scroll?: boolean;
  readonly onSize?: (size: { width: number; height: number }) => void;
}

export const size = (width: number, height: number): Modifier => ({
  style: { width, height, flexShrink: 0 },
});
export const width = (value: number): Modifier => ({ style: { width: value } });
export const height = (value: number): Modifier => ({ style: { height: value } });
export const fillMaxWidth = (): Modifier => ({ style: { width: "100%" } });
export const defaultMinSize = (min: { minWidth?: number; minHeight?: number }): Modifier => ({
  style: min,
});
export const padding = (start: number, top: number, end: number, bottom: number): Modifier => ({
  style: {
    [I18nManager.isRTL ? "paddingRight" : "paddingLeft"]: start,
    [I18nManager.isRTL ? "paddingLeft" : "paddingRight"]: end,
    paddingTop: top,
    paddingBottom: bottom,
  },
});
export const rotate = (degrees: number): Modifier => ({
  style: { transform: `rotate(${degrees}deg)` },
});
export const semantics = (value: { contentDescription?: string }): Modifier =>
  value.contentDescription === undefined ? {} : { label: value.contentDescription };
export const testID = (value: string): Modifier => ({ testID: value });
export const verticalScroll = (): Modifier => ({ scroll: true });
export const onSizeChanged = (
  onSize: (size: { width: number; height: number }) => void,
): Modifier => ({ onSize });

export function applyModifiers(modifiers: readonly Modifier[] = []) {
  const last = <Key extends keyof Modifier>(key: Key) =>
    modifiers.findLast((modifier) => modifier[key] !== undefined)?.[key];
  const style: ViewStyle = Object.assign({}, ...modifiers.map((modifier) => modifier.style));
  return {
    style,
    label: last("label"),
    testID: last("testID"),
    scroll: last("scroll") ?? false,
    onSize: last("onSize"),
  };
}
export const paddingAll = (value: number): Modifier => ({ style: { padding: value } });
export const fillMaxSize = (): Modifier => ({ style: { width: "100%", height: "100%" } });
export const background = (color: string): Modifier => ({ style: { backgroundColor: color } });
export const cornerRadius = (radius: number): Modifier => ({ style: { borderRadius: radius } });
