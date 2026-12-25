export type ThemeVariables = Readonly<Record<string, string | number>>;

const STYLE_OF_PREFIX = {
  accent: "accentColor",
  bg: "backgroundColor",
  border: "borderColor",
  text: "color",
} as const;

export type ResolvedStyle = {
  -readonly [Prefix in keyof typeof STYLE_OF_PREFIX as (typeof STYLE_OF_PREFIX)[Prefix]]?: string;
} & { fontFamily?: string };

/** `color` (#rgb, #rrggbb, #rrggbbaa, rgb() or rgba() with commas) with its alpha times `alpha`. */
export function colorWithAlpha(color: string, alpha: number): string {
  const hex = /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.exec(color)?.[1];
  const channels = hex
    ? (hex.length === 3 ? [...hex].map((digit) => digit + digit) : hex.match(/../g)!).map(
        (pair, index) => Number.parseInt(pair, 16) / (index === 3 ? 255 : 1),
      )
    : /^rgba?\(([^)]*)\)$/i.exec(color)?.[1]?.split(",").map(Number);
  if (!channels || channels.length < 3 || channels.some(Number.isNaN)) return color;
  const [red, green, blue, own = 1] = channels;
  return `rgba(${red}, ${green}, ${blue}, ${Number((own * alpha).toFixed(3))})`;
}

/**
 * The theme colors that utility classes name, as values. A style takes the class itself; this is
 * for what takes no class: an icon's tint, a gradient stop, a native view's prop.
 */
export function resolveClassNames(classNames: string, variables: ThemeVariables): ResolvedStyle {
  const style: ResolvedStyle = {};
  for (const name of classNames.split(/\s+/)) {
    if (name === "font-mono") style.fontFamily = "monospace";
    const match = /^(accent|bg|border|text)-(.+?)(?:\/(\d+))?$/.exec(name);
    const value = match && variables[`--color-${match[2]}`];
    if (typeof value !== "string") continue;
    const alpha = match![3];
    style[STYLE_OF_PREFIX[match![1] as keyof typeof STYLE_OF_PREFIX]] =
      alpha === undefined ? value : colorWithAlpha(value, Number(alpha) / 100);
  }
  return style;
}
