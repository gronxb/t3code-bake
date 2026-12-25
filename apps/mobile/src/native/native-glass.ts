import { isGlassEffectAPIAvailable } from "../platform/glass-effect";
import { Platform } from "../platform/host-platform";

import { supportsNativeLiquidGlass } from "../lib/native-glass-capability";

export const NATIVE_LIQUID_GLASS_SUPPORTED = supportsNativeLiquidGlass(
  Platform.OS,
  isGlassEffectAPIAvailable(),
);

/**
 * Whether UIKit draws the bars of a page: content then slides under them and gets its insets from
 * the system, and search folds into a button of the bar.
 * Engine gap (#1170): the app draws its bars, see PageBar.tsx.
 */
export const SYSTEM_BARS_SUPPORTED = false;
