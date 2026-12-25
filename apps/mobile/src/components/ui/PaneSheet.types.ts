import type { ComponentProps } from "react";
import type { FormSheet } from "../../platform/screens";

export type PaneSheetProps = Omit<
  ComponentProps<typeof FormSheet>,
  "prefersGrabberVisible" | "preferredCornerRadius" | "nativeContainerStyle"
>;
