import { Dynamic } from "./Dynamic";
import { BackHandler } from "@bake-native/react";
import { ScreenStack } from "@bake-native/react/screens";
import { Header } from "@bake-native/react/ui";
import { hasNativeScreens } from "@bake-native/screens";
import { View } from "./views";
import {
  createNavigatorFactory,
  NavigationProvider,
  StackActions,
  StackRouter,
  createScreenFactory,
  useNavigationBuilder,
  usePreventRemoveContext,
  type NavigatorTypeBagBase,
  type ParamListBase,
  type RouteProp,
  type StackActionHelpers,
  type StackNavigationState,
  type StackRouterOptions,
  type StaticConfig,
  type TypedNavigator,
} from "@react-navigation/core";
import type {
  NativeStackNavigationEventMap,
  NativeStackNavigationOptions,
  NativeStackNavigatorProps,
  NativeStackTypeBag,
} from "./native-stack-types";
import {
  createContext,
  Fragment,
  use,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from "react";

import { PageFrame } from "../native/PageFrame";
import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";
import { expectReturn, forgetPage, holdsBackKey, pageHold } from "./held-page";
import { target } from "./host-platform";
import { screenEntry } from "./native-stack-screens";
import { useLeaveGuard } from "./page-leave";

export type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
  NativeStackNavigationEventMap,
  NativeStackNavigationOptions,
  NativeStackNavigationProp,
  NativeStackNavigatorProps,
  NativeStackTypeBag,
} from "./native-stack-types";

export { HeaderHeightContext } from "./native-stack-header-height";

/** A screen of a static navigator; the function only gives its parts their types. */
export const createNativeStackScreen = createScreenFactory<NativeStackTypeBag>();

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
  /** The workspace's own stack: it lies in a page of the envelope and has pages of the host. */
  readonly workspace?: boolean;
}

/** Whether a stack is drawn inside a page of another one. */
const InsidePageContext = createContext(false);

/** Closes the sheet whose first page this is. */
const SheetCloseContext = createContext<(() => void) | null>(null);

/** Asks the page instead of the host's own back, which would remove it first. */
function useHeldBack(active: boolean, onBack: () => boolean) {
  const back = useEffectEvent(onBack);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the host's back while the page on top is held
  useEffect(() => {
    if (!active || !hasNativeScreens()) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => back());
    return () => subscription.remove();
  }, [active]);
}

/**
 * Draws a stack's routes with the host's own screen container.
 *
 * Engine gaps: a sheet cannot stop at a part of the height (`sheetAllowedDetents`), so it covers
 * the page. And the host does not tell when a screen has finished moving in, so `transitionEnd`
 * comes only for a screen that left; WelcomeRouteScreen and usePullRequestDiff wait for both.
 *
 * Engine gap (#1170): the host cannot hold a page, so its back is caught before it, and a page
 * that it removed all the same comes back as a new visit, which the host takes for a new screen.
 */
export function NativeStackView({
  state,
  navigation,
  descriptors,
  describe,
  presentationEnvelope = false,
  workspace = false,
}: NativeStackViewProps) {
  // Engine gap (#1170): of the stacks with an id only the last one that opened hears the back key,
  // also after it is gone. So a stack inside a page, such as the one of a sheet, has no pages of the
  // host: it draws the page on top and takes Back itself.
  const closeSheetAround = use(SheetCloseContext);
  const plain = use(InsidePageContext) && !presentationEnvelope && !workspace;
  const descriptorOf = (route: StackNavigationState<ParamListBase>["routes"][number]) =>
    descriptors[route.key] ?? describe(route, true);
  const { preventedRoutes } = usePreventRemoveContext();
  const [visits, setVisits] = useState<Readonly<Record<string, number>>>({});
  const screens = state.routes.map((route) => {
    const descriptor = descriptorOf(route);
    const { options } = descriptor;
    const visit = visits[route.key];
    return {
      ...screenEntry(visit ? `${route.key}:${visit}` : route.key, options, target === "ios"),
      route,
      // A page that slides away is drawn from its last entry: its route has no descriptor any more.
      descriptor,
      hold: pageHold(options, preventedRoutes[route.key]?.preventRemove === true),
    };
  });
  const pop = (routeKey: string) =>
    navigation.dispatch({ ...StackActions.pop(), source: routeKey, target: state.key });

  const top = screens.at(-1)!;
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const held = holdsBackKey(top.hold, top.descriptor.options);
  useHeldBack(tabActive && screens.length > 1 && (plain || held), () => {
    if (!top.descriptor.navigation.isFocused()) return false;
    if (top.hold === "asks" || !held) pop(top.route.key);
    return true;
  });
  useLeaveGuard(screens.some(({ hold }) => hold === "asks"));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops what a page kept once its route is gone
  useEffect(() => {
    for (const key of Object.keys(visits)) {
      if (!state.routes.some((route) => route.key === key)) forgetPage(key);
    }
  }, [state.routes, visits]);

  const draw = ({ route, descriptor, hold }: (typeof screens)[number]) => {
    const { options } = descriptor;
    const isFirst = route.key === screens[0]!.route.key;
    // Engine gap (#1170): a sheet has no grabber and does not follow a swipe down, the only way out
    // of some of them. So their bar gets a close button where it has none.
    const closeSheet = isFirst
      ? closeSheetAround
      : options.presentation === "formSheet" && options.gestureEnabled !== false
        ? () => pop(route.key)
        : null;
    const content = (
      <View
        style={[
          // Engine gap (#1170): the web box of a screen is no flex container, so it needs the height.
          { flex: 1, height: "100%" },
          options.contentStyle as object,
          target === "ios" && hold !== "free" && { touchAction: "pan-y" },
        ]}
      >
        {/* The app draws its own bar. Without this, UIKit shows an empty one above each page. */}
        {target === "ios" ? <Header hidden /> : null}
        <PageFrame
          options={options}
          canGoBack={!isFirst}
          onBack={() => pop(route.key)}
          onClose={closeSheet}
        >
          <SheetCloseContext value={closeSheet}>
            <InsidePageContext value>{descriptor.render()}</InsidePageContext>
          </SheetCloseContext>
        </PageFrame>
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
  };
  if (plain) return <Fragment key={top.route.key}>{draw(top)}</Fragment>;

  return (
    <ScreenStack
      // The workspace's stack lies in the first page of the stack that presents over it, and both
      // draw routes of one navigator. The host takes a stack with an id for a tab: one id for both
      // makes a push replace that first page, and of two tabs only one hears the back key. So the
      // stack that covers all has none.
      stackId={presentationEnvelope ? undefined : state.key}
      screens={screens}
      renderScreen={draw}
      onDismiss={(screenKey) => {
        const key = screens.find((screen) => screen.key === screenKey)?.route.key;
        if (key === undefined) return;
        pop(key);
        const stays = (navigation.getState() as typeof state).routes.some(
          (route) => route.key === key,
        );
        if (stays) {
          expectReturn(key);
          setVisits((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
        } else {
          navigation.emit({ type: "transitionEnd", data: { closing: true }, target: key });
        }
      }}
    />
  );
}

function NativeStackNavigator({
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
  return (
    <Dynamic as={NavigationContent}>
      <NativeStackView
        state={state}
        describe={describe}
        descriptors={descriptors}
        navigation={navigation}
      />
    </Dynamic>
  );
}

export function createNativeStackNavigator<
  const ParamList extends ParamListBase,
  const NavigatorID extends string | undefined = string | undefined,
  const TypeBag extends NavigatorTypeBagBase = NativeStackTypeBag<ParamList, NavigatorID>,
  const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config?: Config): TypedNavigator<TypeBag, Config> {
  return createNavigatorFactory(NativeStackNavigator)(config);
}
