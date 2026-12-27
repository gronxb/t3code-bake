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
    /** The trigger takes the width that its parent gives, as a row does. Without it, its own width. */
    readonly fill?: boolean;
  };
