import type { MenuAction } from "../../platform/menu";

/** The lines of a menu level. An inline submenu is a group of its own between lines, as in UIKit. */
export function menuGroups(
  actions: ReadonlyArray<MenuAction>,
): ReadonlyArray<ReadonlyArray<MenuAction>> {
  const groups: MenuAction[][] = [];
  let open: MenuAction[] | null = null;
  for (const action of actions) {
    if (action.attributes?.hidden) continue;
    if (action.displayInline && action.subactions) {
      groups.push(...menuGroups(action.subactions).map((group) => [...group]));
      open = null;
    } else if (open) {
      open.push(action);
    } else {
      open = [action];
      groups.push(open);
    }
  }
  return groups;
}
