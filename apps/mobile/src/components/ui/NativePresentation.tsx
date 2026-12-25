import { requireNativeView } from "../../platform/native-modules";
import type { ComponentType } from "react";

import { Dynamic } from "../../platform/Dynamic";

import type { PresentationSourceProps } from "./NativePresentation.types";

const NativeSource: ComponentType<PresentationSourceProps> = requireNativeView(
  "T3NativeControls",
  "PresentationSource",
);

export function PresentationSource(props: PresentationSourceProps) {
  return <Dynamic as={NativeSource} {...props} collapsableChildren={false} />;
}
