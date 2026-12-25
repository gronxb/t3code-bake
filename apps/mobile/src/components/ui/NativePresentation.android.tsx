import { View } from "../../platform/views";

import type { PresentationSourceProps } from "./NativePresentation.types";

export function PresentationSource({ identifier: _identifier, ...props }: PresentationSourceProps) {
  return <View {...props} />;
}
