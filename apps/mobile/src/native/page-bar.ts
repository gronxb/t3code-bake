import type { ReactElement, ReactNode } from "react";

import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import type { MenuAction } from "../platform/menu";
import type { NativeStackHeaderItem } from "../platform/native-stack-types";
import type { SearchBarOptions } from "../platform/screens";

interface BarControl {
  readonly key: string;
  readonly label: string;
  /** A symbol's name. Without one, the control shows its label. */
  readonly icon: string | undefined;
  readonly disabled: boolean;
  readonly prominent: boolean;
  /** Stands on one glass with the control beside it that shares too. */
  readonly shares: boolean;
  readonly tintColor: string | undefined;
}

export type BarItem =
  | (BarControl & { readonly kind: "button"; readonly onPress: () => void })
  | (BarControl & {
      readonly kind: "menu";
      readonly title: string | undefined;
      readonly actions: MenuAction[];
      readonly onSelect: (id: string) => void;
    })
  | { readonly kind: "own"; readonly key: string; readonly element: ReactElement }
  /** Without a width, it takes the room that is left. */
  | { readonly kind: "space"; readonly key: string; readonly width: number | undefined };

/** What a page says about its bars, before the bar draws it. */
export interface PageBarOptions {
  readonly title?: string;
  readonly headerShown?: boolean;
  readonly headerTitle?: string | ((props: { readonly children: string }) => ReactNode);
  readonly headerTitleMenu?: ReadonlyArray<AppBarMenuItem>;
  readonly unstable_headerSubtitle?: unknown;
  readonly unstable_navigationItemStyle?: unknown;
  readonly headerSubtitleStyle?: { readonly color?: string };
  readonly headerBackVisible?: boolean;
  readonly headerShadowVisible?: boolean;
  readonly headerSearchBarOptions?: SearchBarOptions;
  readonly unstable_headerLeftItems?: unknown;
  readonly unstable_headerRightItems?: unknown;
  readonly unstable_headerToolbarItems?: unknown;
}

export interface MenuLineInput {
  readonly type: string;
  readonly label?: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly description?: string;
  readonly icon?: { readonly name?: string };
  readonly items?: ReadonlyArray<MenuLineInput>;
  readonly inline?: boolean;
  readonly hidden?: boolean;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
  readonly state?: "off" | "on" | "mixed";
  readonly onPress?: () => void;
}

/** A menu's lines, each named by its place, and what to run for a name. */
export function barMenu(items: ReadonlyArray<MenuLineInput>) {
  const run = new Map<string, () => void>();
  const read = (level: ReadonlyArray<MenuLineInput>, parent: string): MenuAction[] =>
    level.flatMap((item, index): MenuAction[] => {
      if (item.hidden) return [];
      const id = `${parent}${index}`;
      const shared = {
        id,
        title: item.label ?? item.title ?? "",
        ...(item.icon?.name !== undefined && { image: item.icon.name }),
      };
      if (item.items) {
        const subactions = read(item.items, `${id}.`);
        return item.inline && !shared.title ? subactions : [{ ...shared, subactions }];
      }
      if (!item.disabled && item.onPress) run.set(id, item.onPress);
      const subtitle = item.subtitle ?? item.description;
      return [
        {
          ...shared,
          ...(subtitle && { subtitle }),
          ...(item.state && { state: item.state }),
          attributes: { disabled: Boolean(item.disabled), destructive: Boolean(item.destructive) },
        },
      ];
    });
  const actions = read(items, "");
  return { actions, onSelect: (id: string) => run.get(id)?.() };
}

function barItem(item: NativeStackHeaderItem, index: number): BarItem[] {
  const key = item.identifier ?? `${item.type}:${item.accessibilityLabel ?? item.label ?? index}`;
  if (item.type === "custom") return [{ kind: "own", key, element: item.element }];
  if (item.type === "spacing") {
    return [
      { kind: "space", key: `space:${index}`, width: item.flexible ? undefined : item.spacing },
    ];
  }
  if (item.type !== "button" && item.type !== "menu") return [];
  const control: BarControl = {
    key,
    label: item.accessibilityLabel || item.label || item.menu?.title || "",
    icon: item.icon?.name,
    disabled: Boolean(item.disabled),
    prominent: item.variant === "prominent",
    shares: item.sharesBackground !== false,
    tintColor: item.tintColor === undefined ? undefined : String(item.tintColor),
  };
  return item.type === "menu"
    ? [{ ...control, kind: "menu", title: item.menu.title, ...barMenu(item.menu.items) }]
    : [{ ...control, kind: "button", onPress: () => item.onPress?.() }];
}

function barItems(factory: unknown): BarItem[] {
  if (typeof factory !== "function") return [];
  const items: ReadonlyArray<NativeStackHeaderItem> = factory({});
  return items.flatMap(barItem);
}

export interface PageBar {
  readonly title: string;
  readonly ownTitle: ReactNode;
  readonly titleMenu: ReadonlyArray<AppBarMenuItem>;
  readonly subtitle: string | undefined;
  readonly subtitleColor: string | undefined;
  readonly hasBack: boolean;
  readonly hasLine: boolean;
  /** The title stands beside the back button, not in the middle. */
  readonly titleLeads: boolean;
  readonly leading: ReadonlyArray<BarItem>;
  /** From the title to the edge. */
  readonly trailing: ReadonlyArray<BarItem>;
  readonly search: SearchBarOptions | undefined;
}

/** The bar over a page, or null for a page without one. */
export function pageBar(options: PageBarOptions, canGoBack: boolean): PageBar | null {
  if (options.headerShown === false) return null;
  const { headerTitle, unstable_headerSubtitle: subtitle } = options;
  const title = (typeof headerTitle === "string" ? headerTitle : options.title) ?? "";
  return {
    title,
    ownTitle: typeof headerTitle === "function" ? headerTitle({ children: title }) : undefined,
    titleMenu: options.headerTitleMenu ?? [],
    subtitle: typeof subtitle === "string" && subtitle !== "" ? subtitle : undefined,
    subtitleColor: options.headerSubtitleStyle?.color,
    hasBack: canGoBack && options.headerBackVisible !== false,
    hasLine: options.headerShadowVisible !== false,
    titleLeads: options.unstable_navigationItemStyle === "editor",
    leading: barItems(options.unstable_headerLeftItems),
    // Screens name these from the edge inward.
    trailing: barItems(options.unstable_headerRightItems).reverse(),
    search: options.headerSearchBarOptions,
  };
}

/** The bar with a close button, unless it starts with a button of its own. */
export function withClose(bar: PageBar, label: string, onPress: () => void): PageBar {
  if (bar.hasBack || bar.leading.length > 0) return bar;
  const close: BarItem = {
    kind: "button",
    key: "close",
    label,
    icon: "xmark",
    disabled: false,
    prominent: false,
    shares: false,
    tintColor: undefined,
    onPress,
  };
  return { ...bar, leading: [close] };
}

/** The bar below a page. */
export const pageToolbar = (options: PageBarOptions): ReadonlyArray<BarItem> =>
  barItems(options.unstable_headerToolbarItems);

/** The controls that stand on one glass each. A space, an own view and a prominent control end a group. */
export function barGroups(items: ReadonlyArray<BarItem>): ReadonlyArray<ReadonlyArray<BarItem>> {
  const shares = (item: BarItem | undefined) =>
    item !== undefined && "shares" in item && item.shares && !item.prominent;
  const groups: BarItem[][] = [];
  for (const item of items) {
    const group = groups.at(-1);
    if (group && shares(item) && shares(group.at(-1))) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

export const BAR_MARGIN = 8;
export const BAR_BUTTON_SIZE = 44;

const itemsWidth = (items: ReadonlyArray<BarItem>): number =>
  items.reduce(
    (width, item) => width + (item.kind === "space" ? (item.width ?? 0) : BAR_BUTTON_SIZE),
    0,
  );

/** What the buttons before and after the title need. The title gets the rest. */
export const barSideWidths = (bar: PageBar) => ({
  leading: (bar.hasBack ? BAR_BUTTON_SIZE : 0) + itemsWidth(bar.leading),
  trailing: itemsWidth(bar.trailing),
});

/** What the bar's buttons and margins take from the width of a title that sizes itself. */
export function barItemsWidth(bar: PageBar): number {
  const { leading, trailing } = barSideWidths(bar);
  return 4 * BAR_MARGIN + leading + trailing;
}
