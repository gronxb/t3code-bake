import { requireNativeView } from "../../platform/native-modules";
import { StyleSheet } from "../../platform/style";
import { type ViewProps } from "../../platform/views";

import type { FrostedCutoutProps } from "./FrostedCutout.types";

const NativeFrostedCutout = requireNativeView<ViewProps & FrostedCutoutProps>(
  "T3NativeControls",
  "FrostedCutout",
);

export function FrostedCutout(props: FrostedCutoutProps) {
  return <NativeFrostedCutout {...props} pointerEvents="none" style={StyleSheet.absoluteFill} />;
}
