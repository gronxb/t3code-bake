/** @jsxImportSource react */
import "../../../native/crypto/Crypto.web";
import "../../../native/secure-storage/SecureStorage.web";
import "../../../native/sqlite/Sqlite.web";
import { RegistryContext } from "@effect/atom-react";
import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  StackActions,
} from "@react-navigation/core";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, use, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { DarkTheme } from "../../platform/navigation";
import { AppearancePreferencesProvider } from "../settings/appearance/AppearancePreferencesProvider";
import { WorkspaceSidebarFooterContext } from "./workspace-presentation-context";
import { createWorkspaceStackNavigator } from "./createWorkspaceStackNavigator.ios";

function Columns({ split, children }: { split: boolean; children: ReactNode }) {
  const footer = use(WorkspaceSidebarFooterContext);
  return (
    <>
      {split && <aside>{footer}</aside>}
      <main>{children}</main>
    </>
  );
}

function isVisible(node: HTMLElement): boolean {
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    if (current.style.display === "none") return false;
  }
  return true;
}

it.each([true, false])(
  "keeps one reachable tab bar when a thread covers Home in split mode (%s)",
  async (split) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const Stack = createWorkspaceStackNavigator<Record<string, undefined>>();
    const navigation = createNavigationContainerRef<Record<string, undefined>>();
    const container = document.createElement("div");
    const root = createRoot(container);
    const registry = AtomRegistry.make();
    const placements = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[role="tablist"]'))
        .filter(isVisible)
        .map((node) => {
          expect(node.querySelector('[role="tab"]')).not.toBeNull();
          if (node.closest("aside")) {
            expect(node.classList.contains("shrink-0")).toBe(true);
            return "sidebar";
          }
          expect(node.closest("main")).not.toBeNull();
          expect(node.classList.contains("absolute")).toBe(true);
          return "window";
        });
    const visiblePages = () =>
      Array.from(container.querySelectorAll<HTMLElement>("main p"))
        .filter(isVisible)
        .map((node) => node.textContent);
    try {
      await act(async () =>
        root.render(
          <RegistryContext value={registry}>
            <AppearancePreferencesProvider>
              <BaseNavigationContainer theme={DarkTheme} ref={navigation}>
                <Stack.Navigator
                  layout={({ children }) => <Columns split={split}>{children}</Columns>}
                >
                  <Stack.Screen name="Home">{() => <p>Home</p>}</Stack.Screen>
                  <Stack.Screen name="Thread">{() => <p>Thread</p>}</Stack.Screen>
                  <Stack.Screen name="Sheet" options={{ presentation: "formSheet" }}>
                    {() => <p>Sheet</p>}
                  </Stack.Screen>
                </Stack.Navigator>
              </BaseNavigationContainer>
            </AppearancePreferencesProvider>
          </RegistryContext>,
        ),
      );
      expect(visiblePages()).toEqual(["Home"]);
      expect(placements()).toEqual(["window"]);
      await act(async () => navigation.dispatch(StackActions.push("Thread")));
      expect(visiblePages()).toEqual(["Thread"]);
      expect(placements()).toEqual(split ? ["sidebar"] : []);
      await act(async () => navigation.dispatch(StackActions.push("Sheet")));
      expect(visiblePages()).toEqual(["Sheet"]);
      expect(placements()).toEqual([]);
      await act(async () => navigation.goBack());
      expect(visiblePages()).toEqual(["Thread"]);
      expect(placements()).toEqual(split ? ["sidebar"] : []);
      await act(async () => navigation.goBack());
      expect(visiblePages()).toEqual(["Home"]);
      expect(placements()).toEqual(["window"]);
    } finally {
      act(() => root.unmount());
      registry.dispose();
      vi.unstubAllGlobals();
    }
  },
);
