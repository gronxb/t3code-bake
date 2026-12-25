import type { ReactNode } from "react";

import type { ViewProps } from "@bake-native/react";

/**
 * Engine gap: no view blurs what lies behind it (`backdrop-filter`). The surfaces that use it lay
 * a nearly opaque colour over the blur, and that colour stays.
 */
export function BlurView(
  _props: Pick<ViewProps, "style" | "pointerEvents"> & {
    readonly intensity?: number;
    readonly tint?: "light" | "dark" | "default";
  },
): ReactNode {
  return null;
}
