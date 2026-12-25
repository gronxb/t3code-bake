import {
  dir,
  StyleSheet as HostStyleSheet,
  type TextStyle as HostTextStyle,
  type ViewStyle as HostViewStyle,
} from "@bake-native/react";

type Size = number | `${number}%`;
type TransformStep = Readonly<Record<string, any>>;

/**
 * The styles that upstream's screens write. `hostStyle` puts them into the names and values that
 * BakeNative takes on an element; what has no such form is listed at `UNSUPPORTED`.
 */
interface WrittenStyle {
  readonly transform?: HostViewStyle["transform"] | ReadonlyArray<TransformStep>;
  readonly position?: "relative" | "absolute" | "static";
  readonly boxShadow?: string;
  readonly paddingInline?: Size;
  readonly paddingInlineStart?: Size;
  readonly paddingInlineEnd?: Size;
  readonly paddingBlock?: Size;
  readonly paddingStart?: Size;
  readonly paddingEnd?: Size;
  readonly marginInlineStart?: Size | "auto";
  readonly marginInlineEnd?: Size | "auto";
  readonly marginStart?: Size | "auto";
  readonly marginEnd?: Size | "auto";
  readonly start?: Size;
  readonly end?: Size;
  readonly borderStartStartRadius?: number;
  readonly borderStartEndRadius?: number;
  readonly borderEndStartRadius?: number;
  readonly borderEndEndRadius?: number;
  readonly borderCurve?: "circular" | "continuous";
  readonly backfaceVisibility?: string;
  readonly cursor?: string;
  readonly experimental_backgroundImage?: string;
  readonly filter?: unknown;
  readonly transformOrigin?: unknown;
  readonly transitionProperty?: string;
  readonly transitionDuration?: number | string;
  readonly transitionDelay?: number | string;
  readonly transitionTimingFunction?: string;
  readonly userSelect?: string;
}
export interface ViewStyle
  extends Omit<HostViewStyle, "transform" | "position" | "pointerEvents">, WrittenStyle {
  readonly pointerEvents?: "auto" | "none" | "box-none" | "box-only";
}
export interface TextStyle
  extends Omit<HostTextStyle, "transform" | "position" | "pointerEvents" | "fontWeight">, ViewStyle {
  readonly fontWeight?: HostTextStyle["fontWeight"] | (string & {});
  readonly fontVariant?: ReadonlyArray<string>;
  readonly includeFontPadding?: boolean;
  readonly textAlignVertical?: string;
  readonly textDecorationColor?: string;
  readonly textDecorationStyle?: string;
  readonly writingDirection?: string;
}
export type ImageStyle = ViewStyle & { readonly tintColor?: string; readonly resizeMode?: string };
export type StyleProp<T> = T | false | "" | 0 | null | undefined | ReadonlyArray<StyleProp<T>>;

/**
 * Engine gaps: BakeNative knows these from a class at most, never on an element, so they are left
 * out. `transition*` makes a change jump instead of glide; the others change the look by a hair.
 */
const UNSUPPORTED = new Set([
  "backfaceVisibility",
  "borderCurve",
  "cursor",
  "experimental_backgroundImage",
  "filter",
  "fontVariant",
  "includeFontPadding",
  "resizeMode",
  "textAlignVertical",
  "textDecorationColor",
  "textDecorationStyle",
  "tintColor",
  "transformOrigin",
  "transitionDelay",
  "transitionDuration",
  "transitionProperty",
  "transitionTimingFunction",
  "userSelect",
  "writingDirection",
]);

/** Names that follow the writing direction, as [left to right, right to left]. */
const DIRECTED: Readonly<Record<string, readonly [string, string]>> = {
  start: ["left", "right"],
  end: ["right", "left"],
  paddingStart: ["paddingLeft", "paddingRight"],
  paddingEnd: ["paddingRight", "paddingLeft"],
  paddingInlineStart: ["paddingLeft", "paddingRight"],
  paddingInlineEnd: ["paddingRight", "paddingLeft"],
  marginStart: ["marginLeft", "marginRight"],
  marginEnd: ["marginRight", "marginLeft"],
  marginInlineStart: ["marginLeft", "marginRight"],
  marginInlineEnd: ["marginRight", "marginLeft"],
  borderStartStartRadius: ["borderTopLeftRadius", "borderTopRightRadius"],
  borderStartEndRadius: ["borderTopRightRadius", "borderTopLeftRadius"],
  borderEndStartRadius: ["borderBottomLeftRadius", "borderBottomRightRadius"],
  borderEndEndRadius: ["borderBottomRightRadius", "borderBottomLeftRadius"],
};

/** Upstream's list of steps as the CSS text. Null when a step is driven by an animation. */
export function transformText(steps: ReadonlyArray<TransformStep>): string | null {
  const parts: string[] = [];
  for (const step of steps) {
    for (const [name, amount] of Object.entries(step)) {
      if (amount === undefined || name === "perspective") continue;
      if (typeof amount === "object") return null;
      const length = typeof amount === "number" && name.startsWith("translate");
      parts.push(`${name}(${length ? `${amount}px` : amount})`);
    }
  }
  return parts.join(" ") || "none";
}

/** Colors on an element are hex, `rgb(1, 2, 3)` or `rgba(1, 2, 3, 0.4)`: puts the newer form so. */
export function hostColor(color: string): string {
  const match = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(color);
  if (!match) return color;
  const [red, green, blue] = match.slice(1, 4).map((part) => Math.round(Number(part)));
  if (match[4] === undefined) return `rgb(${red}, ${green}, ${blue})`;
  const alpha = Math.min(1, Number(match[4]) / (match[5] ? 100 : 1));
  return `rgba(${red}, ${green}, ${blue}, ${Number(alpha.toFixed(4))})`;
}

/** The first shadow of a `box-shadow` text: an element takes one, and without a spread. */
export function shadowStyle(text: string): Record<string, any> {
  const match = /^\s*(-?[\d.]+)(?:px)?\s+(-?[\d.]+)(?:px)?\s+([\d.]+)(?:px)?(?:\s+-?[\d.]+(?:px)?)?\s+([^,(]+\([^)]*\)|[^,\s]+)/.exec(text);
  if (!match) return {};
  return {
    shadowOffset: { width: Number(match[1]), height: Number(match[2]) },
    shadowRadius: Number(match[3]),
    shadowOpacity: 1,
    shadowColor: hostColor(match[4]!),
  };
}

const convert = (written: Record<string, any>): Record<string, any> => {
  const style: Record<string, any> = {};
  for (const [name, value] of Object.entries(written)) {
    if (value === undefined || value === null || UNSUPPORTED.has(name)) continue;
    const directed = DIRECTED[name];
    if (directed) style[directed[dir() === "rtl" ? 1 : 0]] = value;
    else if (name === "transform" && Array.isArray(value)) style.transform = transformText(value) ?? value;
    else if (name === "boxShadow") Object.assign(style, shadowStyle(value));
    else if (name === "paddingInline") style.paddingHorizontal = value;
    else if (name === "paddingBlock") style.paddingVertical = value;
    else if (name === "position" && value === "static") continue;
    else if (typeof value === "string" && value.startsWith("rgb")) style[name] = hostColor(value);
    else style[name] = value;
  }
  return style;
};

const converted = new WeakMap<object, Record<string, any>>();
/** A style as BakeNative takes it. The answer for an object is kept, so a constant stays one. */
export function hostStyle(style: unknown): any {
  if (!style) return undefined;
  if (Array.isArray(style)) return style.map(hostStyle);
  if (typeof style !== "object") return undefined;
  let host = converted.get(style);
  if (!host) converted.set(style, (host = convert(style as Record<string, any>)));
  return host;
}

function flatten(style: unknown, into: Record<string, any> = {}): Record<string, any> {
  if (Array.isArray(style)) for (const part of style) flatten(part, into);
  else if (style) Object.assign(into, style);
  return into;
}

const FILL = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const;
type NamedStyles<T> = { [Name in keyof T]: ViewStyle | TextStyle | ImageStyle };
export const StyleSheet = {
  create: <T extends NamedStyles<T>>(styles: T & NamedStyles<any>): T => styles,
  flatten: <T>(style: StyleProp<T>): T => flatten(style) as T,
  compose: <T>(first: StyleProp<T>, second: StyleProp<T>): StyleProp<T> => [first, second],
  get hairlineWidth(): number {
    return HostStyleSheet.hairlineWidth;
  },
  absoluteFill: FILL,
  absoluteFillObject: FILL,
};
