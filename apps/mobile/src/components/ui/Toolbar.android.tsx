import { NativeHeaderToolbar } from "../../native/NativeHeaderToolbar";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { HorizontalFloatingToolbar, RNHostView } from "../../platform/compose";
import type { ToolbarProps } from "./Toolbar.types";

import { useControlTheme } from "./useControlTheme";

export function Root(props: ToolbarProps) {
  const { colors } = useControlTheme();
  if (props.placement) return <NativeHeaderToolbar {...props} />;
  return (
    <NativeThemeHost
      matchContents
      ignoreSafeAreaKeyboardInsets
      style={{ alignSelf: "center", maxWidth: "100%" }}
    >
      <HorizontalFloatingToolbar
        colors={{
          toolbarContainerColor: colors["--color-grouped-card"],
          toolbarContentColor: colors["--color-foreground"],
        }}
      >
        <RNHostView matchContents>{props.children}</RNHostView>
      </HorizontalFloatingToolbar>
    </NativeThemeHost>
  );
}

// Exports of the module, not members of one object: the build checks each element by its import.
export const Button = NativeHeaderToolbar.Button;
export const Custom = NativeHeaderToolbar.Custom;
export const Label = NativeHeaderToolbar.Label;
export const Menu = NativeHeaderToolbar.Menu;
export const MenuAction = NativeHeaderToolbar.MenuAction;
export const SearchBarSlot = NativeHeaderToolbar.SearchBarSlot;
export const Spacer = NativeHeaderToolbar.Spacer;
