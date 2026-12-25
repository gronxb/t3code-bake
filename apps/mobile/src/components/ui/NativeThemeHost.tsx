import { Host } from "@bake-native/react/ui/swift-ui";
import type { ComponentProps } from "react";
import { useControlTheme } from "./useControlTheme";

// Engine gap (#1170): a host takes no accent color for its controls, so each control sets `tint`.
export function NativeThemeHost(props: Omit<ComponentProps<typeof Host>, "colorScheme">) {
  const { colorScheme } = useControlTheme();
  return <Host {...props} colorScheme={colorScheme} />;
}
