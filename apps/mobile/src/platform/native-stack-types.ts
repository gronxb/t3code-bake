import type {
  DefaultNavigatorOptions,
  NavigationProp,
  ParamListBase,
  StackActionHelpers,
  StackNavigationState,
} from "@react-navigation/core";
import type { ReactNode } from "react";

// What this app sets on a stack's screens. The names are those of upstream's navigator.

export interface NativeStackHeaderItemMenu {
  readonly type: "menu";
  readonly [key: string]: any;
}
export type NativeStackHeaderItem =
  | NativeStackHeaderItemMenu
  | { readonly type: string; readonly [key: string]: any };

export interface NativeStackNavigationOptions {
  readonly title?: string;
  readonly animation?: string;
  readonly animationDuration?: number;
  readonly animationTypeForReplace?: "push" | "pop";
  readonly animationMatchesGesture?: boolean;
  readonly presentation?: string;
  readonly contentStyle?: any;
  readonly gestureEnabled?: boolean;
  readonly fullScreenGestureEnabled?: boolean;
  readonly gestureResponseDistance?: any;
  readonly freezeOnBlur?: boolean;
  readonly headerShown?: boolean;
  readonly header?: (props: any) => ReactNode;
  readonly headerBackground?: (props?: any) => ReactNode;
  readonly headerLeft?: (props: any) => ReactNode;
  readonly headerRight?: (props: any) => ReactNode;
  readonly headerTitle?: string | ((props: any) => ReactNode);
  readonly headerTitleAlign?: "left" | "center";
  readonly headerTitleStyle?: any;
  readonly headerLargeTitleStyle?: any;
  readonly headerStyle?: any;
  readonly headerLargeStyle?: any;
  readonly headerTintColor?: string;
  readonly headerTransparent?: boolean;
  readonly headerShadowVisible?: boolean;
  readonly headerBlurEffect?: string;
  readonly headerBackVisible?: boolean;
  readonly headerBackTitle?: string;
  readonly headerBackButtonDisplayMode?: string;
  readonly headerBackButtonMenuEnabled?: boolean;
  readonly headerLargeTitle?: boolean;
  readonly headerLargeTitleEnabled?: boolean;
  readonly headerSearchBarOptions?: any;
  readonly scrollEdgeEffects?: any;
  readonly sheetAllowedDetents?: number[] | "fitToContents";
  readonly sheetInitialDetentIndex?: number | "last";
  readonly sheetGrabberVisible?: boolean;
  readonly sheetCornerRadius?: number;
  readonly sheetElevation?: number;
  readonly sheetExpandsWhenScrolledToEdge?: boolean;
  readonly sheetLargestUndimmedDetentIndex?: number | "none" | "last";
  readonly statusBarStyle?: string;
  readonly statusBarHidden?: boolean;
  readonly statusBarAnimation?: string;
  readonly navigationBarHidden?: boolean;
  readonly orientation?: string;
  readonly autoHideHomeIndicator?: boolean;
  readonly unstable_headerSubtitle?: string;
  readonly unstable_headerLeftItems?: (props: any) => NativeStackHeaderItem[];
  readonly unstable_headerRightItems?: (props: any) => NativeStackHeaderItem[];
  readonly unstable_sheetFooter?: () => ReactNode;
}

export type NativeStackNavigationEventMap = {
  transitionStart: { data: { closing: boolean } };
  transitionEnd: { data: { closing: boolean } };
  gestureCancel: { data: undefined };
  sheetDetentChange: { data: { index: number; stable: boolean } };
};

export type NativeStackNavigationProp<
  ParamList extends ParamListBase,
  RouteName extends keyof ParamList = string,
  NavigatorID extends string | undefined = undefined,
> = NavigationProp<
  ParamList,
  RouteName,
  NavigatorID,
  StackNavigationState<ParamList>,
  NativeStackNavigationOptions,
  NativeStackNavigationEventMap
> &
  StackActionHelpers<ParamList>;

export type NativeStackNavigatorProps = DefaultNavigatorOptions<
  ParamListBase,
  string | undefined,
  StackNavigationState<ParamListBase>,
  NativeStackNavigationOptions,
  NativeStackNavigationEventMap,
  NativeStackNavigationProp<ParamListBase>
> & { readonly initialRouteName?: string };

export type NativeStackTypeBag<
  ParamList extends ParamListBase = ParamListBase,
  NavigatorID extends string | undefined = string | undefined,
> = {
  ParamList: ParamList;
  NavigatorID: NavigatorID;
  State: StackNavigationState<ParamList>;
  ScreenOptions: NativeStackNavigationOptions;
  EventMap: NativeStackNavigationEventMap;
  NavigationList: {
    [RouteName in keyof ParamList]: NativeStackNavigationProp<ParamList, RouteName, NavigatorID>;
  };
  Navigator: (props: NativeStackNavigatorProps) => ReactNode;
};
