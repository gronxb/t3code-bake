import { Dynamic } from "./Dynamic";
import {
  BaseNavigationContainer,
  createComponentForStaticNavigation,
  createPathConfigForStaticNavigation,
  getActionFromState,
  getStateFromPath,
  NavigationContainerRefContext,
  type InitialState,
  type NavigationContainerRef,
  type NavigationState,
  type Theme,
} from "@react-navigation/core";
import { use, useEffect, useState, type ComponentProps, type ReactNode, type Ref } from "react";

interface FontStyle {
  readonly fontFamily: string;
  readonly fontWeight: "400" | "500" | "600" | "700";
}
declare module "@react-navigation/core" {
  interface Theme {
    dark: boolean;
    colors: Record<"primary" | "background" | "card" | "text" | "border" | "notification", string>;
    fonts: Record<"regular" | "medium" | "bold" | "heavy", FontStyle>;
  }
}

const fonts: Theme["fonts"] = {
  regular: { fontFamily: "sans-serif", fontWeight: "400" },
  medium: { fontFamily: "sans-serif", fontWeight: "500" },
  bold: { fontFamily: "sans-serif", fontWeight: "600" },
  heavy: { fontFamily: "sans-serif", fontWeight: "700" },
};

export const DefaultTheme: Theme = {
  dark: false,
  colors: {
    primary: "rgb(0, 122, 255)",
    background: "rgb(242, 242, 242)",
    card: "rgb(255, 255, 255)",
    text: "rgb(28, 28, 30)",
    border: "rgb(216, 216, 216)",
    notification: "rgb(255, 59, 48)",
  },
  fonts,
};

export const DarkTheme: Theme = {
  dark: true,
  colors: {
    primary: "rgb(10, 132, 255)",
    background: "rgb(1, 1, 1)",
    card: "rgb(18, 18, 18)",
    text: "rgb(229, 229, 231)",
    border: "rgb(39, 39, 41)",
    notification: "rgb(255, 69, 58)",
  },
  fonts,
};

interface NavigationContainerProps {
  readonly ref?: Ref<NavigationContainerRef<ReactNavigation.RootParamList>>;
  readonly theme?: Theme;
  readonly initialState?: InitialState;
  readonly onReady?: () => void;
  readonly onUnhandledAction?: ComponentProps<typeof BaseNavigationContainer>["onUnhandledAction"];
  readonly onStateChange?: (state: NavigationState | undefined) => void;
  readonly children: ReactNode;
}

export function NavigationContainer({
  theme = DefaultTheme,
  ref,
  ...props
}: NavigationContainerProps) {
  return (
    <BaseNavigationContainer
      {...props}
      theme={theme}
      ref={ref as ComponentProps<typeof BaseNavigationContainer>["ref"]}
    />
  );
}

interface Linking {
  readonly prefixes: ReadonlyArray<string>;
  readonly config?: { readonly initialRouteName?: string };
  readonly filter?: (url: string) => boolean;
  readonly getInitialURL?: () => Promise<string | null | undefined>;
  /** Tells the links that arrive while the app runs. Answers with a function that ends it. */
  readonly subscribe?: (listener: (url: string) => void) => () => void;
  readonly getStateFromPath?: typeof getStateFromPath;
  readonly getActionFromState?: typeof getActionFromState;
}
type PathConfig = Parameters<typeof getStateFromPath>[1];

/** The path of `url` below one of the app's `prefixes`, or null when the link is not the app's. */
export function pathOfLink(url: string, prefixes: ReadonlyArray<string>): string | null {
  const prefix = prefixes.find((candidate) => url.startsWith(candidate));
  return prefix === undefined ? null : `/${url.slice(prefix.length).replace(/^\/+/, "")}`;
}

/** The pages that a link names, or undefined when it is not for the app. */
function stateOfLink(linking: Linking, config: PathConfig, url: string | null | undefined) {
  if (!url || linking.filter?.(url) === false) return undefined;
  const path = pathOfLink(url, linking.prefixes);
  return path === null ? undefined : (linking.getStateFromPath ?? getStateFromPath)(path, config);
}

/** Opens the page of each link that arrives while the app runs. */
function ArrivingLinks({
  linking,
  config,
}: {
  readonly linking: Linking;
  readonly config: PathConfig;
}) {
  const navigation = use(NavigationContainerRefContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the host's links
  useEffect(() => {
    if (!navigation) return;
    const open = (url: string) => {
      if (!navigation.isReady()) {
        const ready = navigation.addListener("ready", () => {
          ready();
          open(url);
        });
        return;
      }
      const state = stateOfLink(linking, config, url);
      if (!state) return;
      const known = navigation.getRootState()?.routeNames ?? [];
      if (state.routes.some(({ name }) => !known.includes(name))) return;
      const action = (linking.getActionFromState ?? getActionFromState)(state, config);
      if (action) navigation.dispatch(action);
      else navigation.resetRoot(state);
    };
    return linking.subscribe?.(open);
  }, [navigation, linking, config]);
  return null;
}

export function createStaticNavigation(
  tree: Parameters<typeof createComponentForStaticNavigation>[0],
) {
  const Root = createComponentForStaticNavigation(tree);
  const pathConfig = (linking: Linking): PathConfig => {
    const screens = createPathConfigForStaticNavigation(tree, linking.config);
    return screens && ({ ...linking.config, screens } as PathConfig);
  };
  return function StaticNavigation({
    linking,
    ...props
  }: Omit<NavigationContainerProps, "children" | "initialState"> & { readonly linking?: Linking }) {
    const [config] = useState(() => linking && pathConfig(linking));
    const [start, setStart] = useState<{ readonly state?: InitialState } | null>(
      linking?.getInitialURL ? null : {},
    );
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the link that opened the app, once
    useEffect(() => {
      if (start) return;
      const open = (url: string | null | undefined) =>
        setStart({ state: stateOfLink(linking!, config, url) });
      linking!.getInitialURL!().then(open, () => open(null));
    }, [linking, config, start]);
    if (!start) return null;
    return (
      <NavigationContainer {...props} initialState={start.state}>
        <Dynamic as={Root} />
        {linking ? <ArrivingLinks linking={linking} config={config} /> : null}
      </NavigationContainer>
    );
  };
}
