import { GlassContainer } from "../../platform/glass-effect";
import { NativeHeaderToolbar } from "../../native/NativeHeaderToolbar";
import type { ToolbarProps } from "./Toolbar.types";

export function Root(props: ToolbarProps) {
  if (props.placement) return <NativeHeaderToolbar {...props} />;
  return (
    <GlassContainer style={{ flexDirection: "row", alignItems: "center" }}>
      {props.children}
    </GlassContainer>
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
