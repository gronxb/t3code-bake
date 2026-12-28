import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  StackActions,
} from "@react-navigation/core";
import { act, createContext, use, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { WorkspaceSidebarFooterContext } from "./workspace-presentation-context";
import { createWorkspaceStackNavigator } from "./createWorkspaceStackNavigator.ios";

const Tabs = createContext(false);
vi.mock("./workspace/WorkspaceTabsContext", () => ({
  WorkspaceTabsProvider: ({ children }: { children: ReactNode }) => <Tabs value>{children}</Tabs>,
}));
vi.mock("./workspace/WorkspaceTabDock", () => ({
  WorkspaceTabDock: ({ placement }: { placement: string }) => {
    if (!use(Tabs)) throw new Error("tab bar has no workspace");
    return <nav data-placement={placement} />;
  },
}));
vi.mock("../settings/settings-navigation", () => ({ settingsOpenIn: () => false }));
vi.mock("../../platform/views", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../platform/native-stack", () => ({
  NativeStackView: ({
    state,
    descriptors,
  }: {
    state: { routes: { key: string }[] };
    descriptors: Record<string, { render(): ReactNode }>;
  }) => descriptors[state.routes.at(-1)!.key]!.render(),
}));

function Columns({ split, children }: { split: boolean; children: ReactNode }) {
  const footer = use(WorkspaceSidebarFooterContext);
  return (
    <>
      {split && <aside>{footer}</aside>}
      <main>{children}</main>
    </>
  );
}

it.each([true, false])(
  "keeps one reachable tab bar when a thread covers Home in split mode (%s)",
  async (split) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const Stack = createWorkspaceStackNavigator<Record<string, undefined>>();
    const navigation = createNavigationContainerRef<Record<string, undefined>>();
    const container = document.createElement("div");
    const root = createRoot(container);
    const placements = () =>
      Array.from(container.querySelectorAll("nav"), (node) => node.dataset.placement);
    try {
      await act(async () =>
        root.render(
          <BaseNavigationContainer ref={navigation}>
            <Stack.Navigator layout={({ children }) => <Columns split={split}>{children}</Columns>}>
              <Stack.Screen name="Home">{() => <p>Home</p>}</Stack.Screen>
              <Stack.Screen name="Thread">{() => <p>Thread</p>}</Stack.Screen>
              <Stack.Screen name="Sheet" options={{ presentation: "formSheet" }}>
                {() => <p>Sheet</p>}
              </Stack.Screen>
            </Stack.Navigator>
          </BaseNavigationContainer>,
        ),
      );
      expect(placements()).toEqual(["window"]);
      await act(async () => navigation.dispatch(StackActions.push("Thread")));
      expect(container.querySelector("main")?.textContent).toBe("Thread");
      expect(placements()).toEqual(split ? ["sidebar"] : []);
      await act(async () => navigation.dispatch(StackActions.push("Sheet")));
      expect(placements()).toEqual([]);
      await act(async () => navigation.goBack());
      expect(placements()).toEqual(split ? ["sidebar"] : []);
      await act(async () => navigation.goBack());
      expect(placements()).toEqual(["window"]);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
