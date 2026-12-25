import { isGlassEffectAPIAvailable } from "../platform/glass-effect";
import { Platform } from "@bake-native/react";

import { supportsNativeLiquidGlass } from "../lib/native-glass-capability";

export const NATIVE_LIQUID_GLASS_SUPPORTED = supportsNativeLiquidGlass(
  Platform.OS,
  isGlassEffectAPIAvailable(),
);
