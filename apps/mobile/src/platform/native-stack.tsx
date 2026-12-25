import { ScreenStack } from "@bake-native/react/screens";
import { View } from "@bake-native/react";
import {
  NavigationProvider,
  StackActions,
  type ParamListBase,
  type RouteProp,
  type StackNavigationState,
} from "@react-navigation/core";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { createContext, type ReactNode } from "react";

import { screenEntry } from "./native-stack-screens";

// Types only: upstream's screens are written against them, and nothing of the package is bundled.
export type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
  NativeStackNavigationEventMap,
  NativeStackNavigationOptions,
  NativeStackNavigationProp,
  NativeStackNavigatorProps,
  NativeStackTypeBag,
} from "@react-navigation/native-stack";

/** The height of a native header over the screen. This app draws its own bars, so there is none. */
export const HeaderHeightContext = createContext<number | undefined>(undefined);

/** A screen of a static navigator; the function only gives its parts their types. */
export const createNativeStackScreen = <const Screen,>(screen: Screen): Screen => screen;

interface Descriptor {
  readonly options: NativeStackNavigationOptions;
  readonly navigation: any;
  readonly route: RouteProp<ParamListBase>;
  render(): ReactNode;
}

export interface NativeStackViewProps {
  readonly state: StackNavigationState<ParamListBase>;
  readonly navigation: any;
  readonly descriptors: Record<string, Descriptor>;
  readonly describe: (route: any, placeholder: boolean) => Descriptor;
  readonly presentationEnvelope?: boolean;
}

/**
 * Draws a stack's routes with the host's own screen container.
 *
 * Engine gaps: a sheet cannot stop at a part of the height (`sheetAllowedDetents`), so it covers
 * the page. And the host does not tell when a screen has finished moving in, so `transitionEnd`
 * comes only for a screen that left; WelcomeRouteScreen and usePullRequestDiff wait for both.
 */
export function NativeStackView({ state, navigation, descriptors, describe }: NativeStackViewProps) {
  const descriptorOf = (route: StackNavigationState<ParamListBase>["routes"][number]) =>
    descriptors[route.key] ?? describe(route, true);
  const screens = state.routes.map((route) => ({
    ...screenEntry(route.key, descriptorOf(route).options),
    route,
  }));

  return (
    <ScreenStack
      stackId={state.key}
      screens={screens}
      renderScreen={({ route }) => {
        const descriptor = descriptorOf(route);
        const content = (
          <View style={[{ flex: 1 }, descriptor.options.contentStyle as object]}>
            {descriptor.render()}
          </View>
        );
        // The base page of the workspace is no route of its own, so it has no navigation object.
        return descriptor.navigation ? (
          <NavigationProvider route={descriptor.route} navigation={descriptor.navigation}>
            {content}
          </NavigationProvider>
        ) : (
          content
        );
      }}
      onDismiss={(key) => {
        navigation.emit({ type: "transitionEnd", data: { closing: true }, target: key });
        navigation.dispatch({ ...StackActions.pop(), source: key, target: state.key });
      }}
    />
  );
}
