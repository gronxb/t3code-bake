import { requireNativeView } from "expo";
import { StyleSheet, type ViewProps } from "@bake-native/react";

import type { FrostedCutoutProps } from "./FrostedCutout.types";

const NativeFrostedCutout = requireNativeView<ViewProps & FrostedCutoutProps>(
  "T3NativeControls",
  "FrostedCutout",
);

export function FrostedCutout(props: FrostedCutoutProps) {
  return <NativeFrostedCutout {...props} pointerEvents="none" style={StyleSheet.absoluteFill} />;
}
