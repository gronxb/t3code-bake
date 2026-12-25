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
import { dir } from "@bake-native/react";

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

// Still missing, so their users do not compile yet:
// - AccessibilityInfo (say a text aloud, read "reduce motion"), RefreshControl (pull to refresh),
//   ToastAndroid: no BakeNative counterpart found so far.
// - processColor, useAnimatedValue: used by two Android-only files that are ported by hand.
