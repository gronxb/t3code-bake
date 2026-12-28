import { useGT, useMessages } from "gt-react";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { iosSymbol } from "../../../components/ui/iosSymbol";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { GlassView } from "../../../platform/glass-effect";
import { useKeyboardState } from "../../../platform/keyboard";
import { useSafeAreaInsets } from "../../../platform/safe-area";
import { Pressable, View } from "../../../platform/views";
import {
  selectedNavigationTab,
  visibleNavigationTabs,
  type NavigationTab,
} from "./navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useHiddenNavigationTabs,
  useNavigationTabOrder,
} from "./navigation-tabs";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useFloatingWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { useWorkspaceCompose } from "./useWorkspaceCompose";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";

type Tab = NavigationTab | "settings";

interface TabsProps {
  readonly tabs: ReadonlyArray<{ readonly id: Tab; readonly label: string }>;
  readonly selected: Tab;
  readonly onSelect: (tab: Tab) => void;
}

/** The workspace tab bar: on iOS 26 it floats with compose beside it, before it is full width. */
export function WorkspaceTabDock({
  placement,
}: {
  readonly placement: "column" | "window" | "sidebar";
}) {
  const gt = useGT();
  const m = useMessages();
  const workspace = useWorkspaceTabs()!;
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const selectTab = useSelectWorkspaceTab();
  const floating = useFloatingWorkspaceTabs();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  if (keyboardVisible) return null;
  const tabs = {
    tabs: [
      ...visibleNavigationTabs(order, hidden).map((id) => ({
        id,
        label: m(WORKSPACE_TAB_LABELS[id]),
      })),
      { id: "settings" as const, label: gt`Settings` },
    ],
    selected: selectedNavigationTab(
      order,
      workspace.state.selectedTab,
      workspace.settingsOpen,
      hidden,
    ),
    onSelect: selectTab,
  };
  if (placement === "sidebar") return <FullWidthTabs {...tabs} inline />;
  return floating ? <FloatingTabs {...tabs} /> : <FullWidthTabs {...tabs} />;
}

/** Where UIKit puts its floating bar on an iPhone, and the room it leaves for compose. */
const FLOATING = { height: 62, side: 29, bottom: 21, gap: 12, composeSide: 24 };

// Engine gap (#1170): `TabBar` draws UIKit's bar, but the host pins it across the window's bottom,
// so nothing can stand beside it, and without labels its tabs have no name for VoiceOver.
function FloatingTabs({ tabs, selected, onSelect }: TabsProps) {
  const { colorScheme } = useControlTheme();
  const compose = useWorkspaceCompose();
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: FLOATING.side,
        right: FLOATING.composeSide,
        bottom: FLOATING.bottom,
        height: FLOATING.height,
        flexDirection: "row",
        gap: FLOATING.gap,
      }}
    >
      <GlassView
        accessibilityRole="tablist"
        isInteractive
        colorScheme={colorScheme}
        className="min-w-0 flex-1 flex-row"
        style={{ borderRadius: 999, paddingHorizontal: 13 }}
      >
        {tabs.map(({ id, label }) => {
          const active = id === selected;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              className="min-w-0 flex-1 items-center justify-center"
              onPress={() => onSelect(id)}
            >
              {active ? (
                <View
                  className="absolute rounded-full"
                  style={{
                    left: -10,
                    right: -10,
                    top: 4,
                    bottom: 4,
                    backgroundColor:
                      colorScheme === "dark" ? "rgba(0, 0, 0, 0.4)" : "rgba(0, 0, 0, 0.07)",
                  }}
                />
              ) : null}
              <SymbolView
                name={
                  id === "settings"
                    ? "gearshape"
                    : id === "threads" && active
                      ? iosSymbol("text.bubble.fill")
                      : NAVIGATION_TAB_ICONS[id]
                }
                size={23}
                tintColorClassName={active ? "accent-primary" : "accent-foreground"}
              />
            </Pressable>
          );
        })}
      </GlassView>
      <View style={{ width: FLOATING.height }}>
        {compose === null ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={compose.label}
            onPress={compose.onPress}
          >
            <GlassView
              isInteractive
              colorScheme={colorScheme}
              className="items-center justify-center"
              style={{ height: FLOATING.height, borderRadius: 999 }}
            >
              <SymbolView
                name="square.and.pencil"
                size={22}
                tintColorClassName="accent-foreground"
              />
            </GlassView>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function FullWidthTabs({
  tabs,
  selected,
  onSelect,
  inline,
}: TabsProps & { readonly inline?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityRole="tablist"
      className={
        inline
          ? "shrink-0 flex-row border-t border-header-border bg-sheet-solid"
          : "absolute inset-x-0 bottom-0 flex-row border-t border-header-border bg-sheet-solid"
      }
      style={{ paddingBottom: insets.bottom }}
    >
      {tabs.map(({ id, label }) => {
        const active = id === selected;
        return (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            className="min-w-0 flex-1 items-center justify-center gap-0.5 px-1 py-1"
            style={{ minHeight: 49 }}
            onPress={() => onSelect(id)}
          >
            <SymbolView
              name={id === "settings" ? "gearshape" : NAVIGATION_TAB_ICONS[id]}
              size={23}
              tintColorClassName={active ? "accent-primary" : "accent-foreground-muted"}
            />
            <AppText
              numberOfLines={1}
              className={active ? "text-primary-text" : "text-foreground-muted"}
              style={{ fontSize: 10, lineHeight: 12 }}
            >
              {label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
