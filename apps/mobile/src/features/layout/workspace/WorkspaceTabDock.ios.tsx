import { useGT, useMessages } from "gt-react";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useKeyboardState } from "../../../platform/keyboard";
import { useSafeAreaInsets } from "../../../platform/safe-area";
import { Pressable, View } from "../../../platform/views";
import { selectedNavigationTab, visibleNavigationTabs } from "./navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useHiddenNavigationTabs,
  useNavigationTabOrder,
} from "./navigation-tabs";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";

/**
 * The workspace's tabs along the bottom, as iOS shows them without glass; compose is in the header.
 * Engine gap (#1170): the engine has no tab bar of the system.
 */
export function WorkspaceTabDock(_props: { readonly placement: "column" | "window" }) {
  const gt = useGT();
  const m = useMessages();
  const workspace = useWorkspaceTabs()!;
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const selectTab = useSelectWorkspaceTab();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  if (keyboardVisible) return null;
  const selected = selectedNavigationTab(
    order,
    workspace.state.selectedTab,
    workspace.settingsOpen,
    hidden,
  );
  const tabs = [...visibleNavigationTabs(order, hidden), "settings" as const];
  return (
    <View
      accessibilityRole="tablist"
      className="absolute inset-x-0 bottom-0 flex-row border-t border-header-border bg-sheet-solid"
      style={{ paddingBottom: insets.bottom }}
    >
      {tabs.map((tab) => {
        const active = tab === selected;
        const label = tab === "settings" ? gt`Settings` : m(WORKSPACE_TAB_LABELS[tab]);
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            className="min-w-0 flex-1 items-center justify-center gap-0.5 px-1 py-1"
            style={{ minHeight: 49 }}
            onPress={() => selectTab(tab)}
          >
            <SymbolView
              name={tab === "settings" ? "gearshape" : NAVIGATION_TAB_ICONS[tab]}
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
