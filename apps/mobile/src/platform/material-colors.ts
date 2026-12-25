import themeColors from "../../generated-uniwind-default-theme-variables.json";
import { createNativeThemeColors } from "../lib/nativeTheme";

// Engine gap (#1170): the host does not tell the colors that Android makes from the wallpaper, so
// these are the app's own, and `isDynamicColorAvailable` says so.
export const isDynamicColorAvailable = false;
export const getMaterialColors = ({ scheme }: { readonly scheme: keyof typeof themeColors }) =>
  createNativeThemeColors(themeColors[scheme]);
