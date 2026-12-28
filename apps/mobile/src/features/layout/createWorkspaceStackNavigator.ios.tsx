import {
  createNavigatorFactory,
  StackRouter,
  useNavigationBuilder,
  type NavigatorTypeBagBase,
  type ParamListBase,
  type StackActionHelpers,
  type StackNavigationState,
  type StackRouterOptions,
  type StaticConfig,
  type TypedNavigator,
} from "@react-navigation/core";

import { isPresentedRoute, projectWorkspaceStack } from "../../native/workspace-stack-projection";
import {
  NativeStackView,
  type NativeStackNavigationEventMap,
  type NativeStackNavigationOptions,
  type NativeStackNavigatorProps,
  type NativeStackTypeBag,
} from "../../platform/native-stack";
import { View } from "../../platform/views";
import { settingsOpenIn } from "../settings/settings-navigation";
import { WorkspaceTabDock } from "./workspace/WorkspaceTabDock.ios";
import { WorkspaceTabsProvider } from "./workspace/WorkspaceTabsContext";
import { WorkspaceSidebarFooterContext } from "./workspace-presentation-context";

/**
 * The workspace of the iOS look: Home with the tabs on it, and every other page over Home.
 * The Settings tab's route only selects what Home shows, so it is no page of its own.
 */
function WorkspaceStackNavigator({
  id,
  initialRouteName,
  UNSTABLE_routeNamesChangeBehavior,
  children,
  layout,
  screenListeners,
  screenOptions,
  screenLayout,
  UNSTABLE_router,
}: NativeStackNavigatorProps) {
  const { state, describe, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    StackNavigationState<ParamListBase>,
    StackRouterOptions,
    StackActionHelpers<ParamListBase>,
    NativeStackNavigationOptions,
    NativeStackNavigationEventMap
  >(StackRouter, {
    id,
    initialRouteName,
    UNSTABLE_routeNamesChangeBehavior,
    children,
    layout,
    screenListeners,
    screenOptions,
    screenLayout,
    UNSTABLE_router,
  });
  const isOverlay = (route: { readonly key: string }) =>
    isPresentedRoute(descriptors[route.key]?.options);
  const { primary, detail, overlays } = projectWorkspaceStack(state, isOverlay);
  const routes = primary ? [primary, ...detail, ...overlays] : state.routes;
  const home = primary && descriptors[primary.key];
  const drawn = home
    ? {
        ...descriptors,
        [primary.key]: {
          ...home,
          render: () => (
            <View className="flex-1">
              {home.render()}
              <WorkspaceTabDock placement="window" />
            </View>
          ),
        },
      }
    : descriptors;
  // The layout owns the sidebar, so it and Home must see the same tab selection.
  const footer =
    home && detail.length > 0 && overlays.length === 0 ? (
      <WorkspaceTabDock placement="sidebar" />
    ) : null;
  return (
    <WorkspaceTabsProvider
      settingsOpen={settingsOpenIn(state.routes.filter((route) => !isOverlay(route)))}
    >
      <WorkspaceSidebarFooterContext value={footer}>
        <NavigationContent>
          <NativeStackView
            state={{ ...state, routes, index: routes.length - 1 }}
            describe={describe}
            descriptors={drawn}
            navigation={navigation}
          />
        </NavigationContent>
      </WorkspaceSidebarFooterContext>
    </WorkspaceTabsProvider>
  );
}

export function createWorkspaceStackNavigator<
  const ParamList extends ParamListBase,
  const NavigatorID extends string | undefined = string | undefined,
  const TypeBag extends NavigatorTypeBagBase = NativeStackTypeBag<ParamList, NavigatorID>,
  const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config?: Config): TypedNavigator<TypeBag, Config> {
  return createNavigatorFactory(WorkspaceStackNavigator)(config);
}
