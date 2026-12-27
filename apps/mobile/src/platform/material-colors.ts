import { NativeModuleRegistry } from "@bake-native/core";
import { Hct, argbFromHex, hexFromArgb } from "@material/material-color-utilities";

import type { SystemColors } from "../../native/system-colors/SystemColors.native";
import type { MaterialYouPalette } from "../lib/materialYouPalette.types";

type Scheme = "light" | "dark";
type Role = keyof MaterialYouPalette;
type Family = "accent1" | "accent2" | "accent3" | "neutral2";

/** The part of a system resource's name that stands for a tone. */
const TONES: Readonly<Record<number, number>> = {
  100: 0,
  99: 10,
  95: 50,
  90: 100,
  80: 200,
  70: 300,
  60: 400,
  50: 500,
  40: 600,
  30: 700,
  20: 800,
  10: 900,
  0: 1000,
};

/**
 * Compose's `dynamicLightColorScheme` and `dynamicDarkColorScheme`: from Android 14 on the system
 * names the roles itself, and Android 12 and 13 have the tones to make them from. The columns are
 * the tone in light and in dark.
 */
const ROLES: Readonly<Partial<Record<Role, readonly [Family, number, number]>>> = {
  primary: ["accent1", 40, 80],
  onPrimary: ["accent1", 100, 20],
  primaryContainer: ["accent1", 90, 30],
  onPrimaryContainer: ["accent1", 10, 90],
  secondaryContainer: ["accent2", 90, 30],
  onSecondaryContainer: ["accent2", 10, 90],
  tertiary: ["accent3", 40, 80],
  tertiaryContainer: ["accent3", 90, 30],
  onTertiaryContainer: ["accent3", 10, 90],
  surface: ["neutral2", 98, 6],
  onSurface: ["neutral2", 10, 90],
  onSurfaceVariant: ["neutral2", 30, 80],
  surfaceContainer: ["neutral2", 94, 12],
  surfaceContainerHigh: ["neutral2", 92, 17],
  surfaceContainerHighest: ["neutral2", 90, 22],
  surfaceContainerLow: ["neutral2", 96, 10],
  surfaceContainerLowest: ["neutral2", 100, 4],
  outline: ["neutral2", 50, 60],
  outlineVariant: ["neutral2", 80, 30],
};
const NAMED = Object.keys(ROLES) as ReadonlyArray<keyof typeof ROLES>;

const hex = (color: number) => `#${color.toString(16).padStart(6, "0").toUpperCase()}`;
const snake = (role: string) => role.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

function read(names: string[]): ReadonlyArray<string> | null {
  const system = NativeModuleRegistry.get<SystemColors>("SystemColors");
  return system?.read(names)?.map(hex) ?? null;
}

/** A tone as the system has it, or as Compose makes it from tone 40 of the same family. */
function tone(family: Family, value: number): string | undefined {
  const step = TONES[value];
  const [color] = read([`${family}_${step ?? TONES[40]}`]) ?? [];
  if (color === undefined || step !== undefined) return color;
  const { hue, chroma } = Hct.fromInt(argbFromHex(color));
  return hexFromArgb(Hct.from(hue, chroma, value).toInt()).toUpperCase();
}

/** Android 12 and later make colors from the wallpaper; no other system tells such colors. */
export const isDynamicColorAvailable = tone("accent1", 40) !== undefined;

/** Only while `isDynamicColorAvailable`. */
export function getMaterialColors({ scheme }: { readonly scheme: Scheme }): MaterialYouPalette {
  const dark = scheme === "dark";
  const named = read(NAMED.map((role) => `${snake(role)}_${scheme}`));
  const roles = NAMED.map((role, index) => {
    const [family, light, night] = ROLES[role]!;
    return [role, named?.[index] ?? tone(family, dark ? night : light)];
  });
  return {
    ...(Object.fromEntries(roles) as Record<keyof typeof ROLES, string>),
    inversePrimary: tone("accent1", dark ? 40 : 80)!,
    // Compose takes these three from Material's own scheme, not from the wallpaper.
    errorContainer: dark ? "#8C1D18" : "#F9DEDC",
    onErrorContainer: dark ? "#F9DEDC" : "#410E0B",
    scrim: "#000000",
  } as MaterialYouPalette;
}
