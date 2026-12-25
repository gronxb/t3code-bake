import type { MenuView } from "../../platform/menu";
import type { ComponentProps, ReactNode } from "react";
import type { ViewProps } from "../../platform/views";

export type MenuProps = Omit<ComponentProps<typeof MenuView>, "children" | "themeVariant"> &
  Pick<
    ViewProps,
    | "accessible"
    | "accessibilityActions"
    | "accessibilityLabel"
    | "accessibilityRole"
    | "onAccessibilityAction"
  > & {
    readonly children: ReactNode;
    readonly className?: string;
  };
