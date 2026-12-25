import { Host } from "@bake-native/react/ui/swift-ui";
import type { ComponentProps } from "react";
import { useControlTheme } from "./useControlTheme";

type HostProps = Pick<ComponentProps<typeof Host>, "matchContents" | "style" | "children">;

// Engine gap (#1170): a host takes no accent color for its controls, so each control sets `tint`.
// The build checks the names of a host's props, so they are written out here.
export function NativeThemeHost({ matchContents, style, children }: HostProps) {
  const { colorScheme } = useControlTheme();
  return (
    <Host matchContents={matchContents} style={style} colorScheme={colorScheme}>
      {children}
    </Host>
  );
}
