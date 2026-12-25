import type {
  ImageProps,
  LayoutRectangle,
  PressEvent,
  ScrollViewHandle,
  StyleProp,
  TextInputHandle,
  ViewProps,
  ViewRef,
  ViewStyle,
} from "@bake-native/react";
import { Alert, Animated, dir } from "@bake-native/react";
import { useState } from "react";

// Types that upstream takes from its renderer, in terms of BakeNative's.
export type ColorValue = string;
export type PlatformOSType = "ios" | "android" | "web" | "macos" | "windows";
export type ViewInstance = ViewRef;
export type TextInputInstance = TextInputHandle;
export type ScrollViewInstance = ScrollViewHandle;
export type GestureResponderEvent = PressEvent;
export type ImageSourcePropType = NonNullable<ImageProps["source"]>;
export type ImageStyle = ViewStyle;
export type { StyleProp };
export interface Insets {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}
export interface NativeSyntheticEvent<T> {
  readonly nativeEvent: T;
}
export interface NativeScrollEvent {
  readonly contentOffset: { readonly x: number; readonly y: number };
  readonly contentSize: { readonly width: number; readonly height: number };
  readonly layoutMeasurement: { readonly width: number; readonly height: number };
}
export type TextLayoutEvent = NativeSyntheticEvent<{
  readonly lines: ReadonlyArray<LayoutRectangle & { readonly text: string }>;
}>;
export type TextInputSelectionChangeEvent = NativeSyntheticEvent<{
  readonly selection: { readonly start: number; readonly end: number };
}>;
export type AccessibilityProps = Pick<
  ViewProps,
  Extract<keyof ViewProps, `accessib${string}` | `aria-${string}`>
>;
export interface AccessibilityActionInfo {
  readonly name: string;
  readonly label?: string;
}
export type AccessibilityActionEvent = NativeSyntheticEvent<{ readonly actionName: string }>;

export const I18nManager = {
  get isRTL(): boolean {
    return dir() === "rtl";
  },
};

// Engine gaps. Say a text aloud: a live region does it for text on the screen, so nothing is lost
// where upstream has both. Pull to refresh: the screens load again when they open.
export const AccessibilityInfo = {
  announceForAccessibility(_message: string): void {},
  announceForAccessibilityWithOptions(_message: string, _options: object): void {},
  isReduceMotionEnabled: async (): Promise<boolean> =>
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  addEventListener(_name: "reduceMotionChanged", listener: (reduced: boolean) => void) {
    const query = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
    const report = () => listener(query?.matches ?? false);
    query?.addEventListener("change", report);
    return { remove: () => query?.removeEventListener("change", report) };
  },
};
export interface RefreshControlProps {
  readonly refreshing: boolean;
  readonly onRefresh?: () => void;
  readonly [prop: string]: any;
}
export const RefreshControl = (_props: RefreshControlProps): null => null;

// Engine gap: no short system message (Android's toast). A dialog says the same instead.
export const ToastAndroid = {
  SHORT: 0,
  LONG: 1,
  show(message: string, _duration: number): void {
    Alert.alert(message);
  },
};

/** One animated value for the life of the component. */
export function useAnimatedValue(initial: number, _config?: object): Animated.Value {
  const [value] = useState(() => new Animated.Value(initial));
  return value;
}
