import type { MenuAction } from "../../platform/menu";

const visible = (actions: ReadonlyArray<MenuAction>) =>
  actions.filter((action) => !action.attributes?.hidden);

/**
 * Whether the system's menu can show these lines whole.
 *
 * Engine gap (#1170): a line with a mark takes no second line of text, there is no mark for "mixed",
 * a submenu takes no second line, and every line closes the menu. The app draws such a menu itself.
 */
export function systemMenuShows(actions: ReadonlyArray<MenuAction>): boolean {
  return visible(actions).every(
    (action) =>
      action.state !== "mixed" &&
      !action.attributes?.keepsMenuPresented &&
      !(action.subtitle && (action.state !== undefined || action.subactions?.length)) &&
      systemMenuShows(action.subactions ?? []),
  );
}

export interface SystemMenuSection {
  readonly title: string | undefined;
  readonly actions: ReadonlyArray<MenuAction>;
}

/** The lines of a menu level in the sections of the system. An inline submenu is one of its own. */
export function systemMenuSections(
  actions: ReadonlyArray<MenuAction>,
  title?: string,
): ReadonlyArray<SystemMenuSection> {
  const sections: { title: string | undefined; actions: MenuAction[]; inline: boolean }[] = [];
  if (title) sections.push({ title, actions: [], inline: false });
  for (const action of visible(actions)) {
    if (action.displayInline && action.subactions) {
      const lines = visible(action.subactions);
      if (lines.length > 0) {
        sections.push({ title: action.title || undefined, actions: lines, inline: true });
      }
      continue;
    }
    const last = sections.at(-1);
    if (last && !last.inline) last.actions.push(action);
    else sections.push({ title: undefined, actions: [action], inline: false });
  }
  return sections;
}
