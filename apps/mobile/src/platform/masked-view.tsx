import type { ReactNode } from "react";

import type { ViewProps } from "@bake-native/react";

/**
 * Engine gap: a view cannot be masked by another (`mask-image`). The only user is the light that
 * moves over a running step's text. Without the mask it would be a hard-edged box, so it is not drawn.
 */
export function MaskedView(
  _props: Pick<ViewProps, "style"> & {
    readonly maskElement: ReactElementLike;
    readonly children?: ReactNode;
  },
): ReactNode {
  return null;
}
type ReactElementLike = Exclude<ReactNode, undefined>;
