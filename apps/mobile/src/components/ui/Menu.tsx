import { Menu as DrawnMenu } from "./Menu.android";
import type { MenuProps } from "./Menu.types";
import { menuTree } from "./menuTree";
import { NativeThemeHost } from "./NativeThemeHost";

/** The system's menu where it can show every line whole, otherwise the menu that the app draws. */
export function Menu(props: MenuProps) {
  return menuTree(props, NativeThemeHost, DrawnMenu);
}
