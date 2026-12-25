import type { ViewProps } from "./views";

export type GlassStyle = "regular" | "clear" | "none";

export interface GlassViewProps extends ViewProps {
  readonly glassEffectStyle?:
    | GlassStyle
    | { readonly style: GlassStyle; readonly animate?: boolean };
  readonly tintColor?: string;
  readonly isInteractive?: boolean;
  readonly colorScheme?: "auto" | "light" | "dark";
}

export interface GlassContainerProps extends ViewProps {
  readonly spacing?: number;
}
