import { useGT, useLocale } from "gt-react";
import { iosThreadMenuTitle } from "@t3tools/client-runtime/mobile-thread-title";

import { Toolbar } from "./Toolbar";
import { AppActivityIndicator } from "./AppActivityIndicator";
import type { SearchBarCommands } from "../../platform/screens";
import { NavigationContext, NavigationRouteContext } from "@react-navigation/core";
import { use, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { View } from "../../platform/views";
import { createNativeHeaderMenu } from "./nativeHeaderMenu.ios";
import { NativeStackScreenOptions, useScreenOptionsWriter } from "../../native/StackHeader";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType } from "../../native/native-layout-metrics";
import { isDuoDevice } from "../../lib/device-type";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/AdaptiveWorkspaceLayout";
import { useSidebarToggle } from "../../features/layout/useSidebarToggle";
import { InspectorCloseContext } from "../../features/layout/inspector-bar-store";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type { AppBarMenu, AppBarProps } from "./AppBar.types";
import type { AppSymbolName } from "./AppSymbol";
import { useControlTheme } from "./useControlTheme";

export const listSearchMode = "inline";

function iosIcon(icon: AppSymbolName) {
  return typeof icon === "string" ? icon : icon.ios;
}

export function AppBar(props: AppBarProps) {
  const gt = useGT();
  const locale = useLocale();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const { layout } = useAdaptiveWorkspaceLayout();
  const sidebarToggle = useSidebarToggle();
  const closeInspector = use(InspectorCloseContext);
  const setOptions = useScreenOptionsWriter();
  const ownsInspectorBar = closeInspector !== null && !props.embedded && !props.sheet;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an inspector pane that stops drawing its bar must not leave it in the out-of-tree inspector bar
  useLayoutEffect(() => {
    if (!ownsInspectorBar || !setOptions) return;
    setOptions({ headerShown: true });
    return () => setOptions({ headerShown: false });
  }, [ownsInspectorBar, setOptions]);
  const splitBackPress = props.backInSplitView?.onPress ?? props.onBack;
  const splitBack =
    layout.usesSplitView && props.backInSplitView && splitBackPress
      ? { ...props.backInSplitView, onPress: splitBackPress }
      : null;
  const navigation = use(NavigationContext);
  const route = use(NavigationRouteContext);
  // A thread opened from another thread sits on it, not beside the list, so it keeps Back.
  const threadBelow = useSyncExternalStore(
    (onChange) => navigation?.addListener("state", onChange) ?? (() => {}),
    () => {
      const routes = navigation?.getState()?.routes;
      const index = routes?.findIndex((candidate) => candidate.key === route?.key) ?? -1;
      return route?.name === "Thread" && index > 0 && routes?.[index - 1]?.name === "Thread";
    },
  );
  const listBeside = layout.usesSplitView && props.onBackToList !== undefined && !threadBelow;
  const rootBack =
    ownsInspectorBar && props.onBack
      ? props.onBack
      : !layout.usesSplitView && props.onBackToList && navigation?.canGoBack() === false
        ? props.onBackToList
        : props.guardBack && props.onBack
          ? props.onBack
          : null;
  const { themeVariables } = useAppearancePreferences();
  const { colors } = useControlTheme();
  const { menus } = props;
  const search = props.search ?? undefined;
  const searchBarRef = useRef<SearchBarCommands>(null);
  const nativeSearchText = useRef(search?.value ?? "");
  const searchValue = search?.value;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native search bar keeps its own text; a value the caller changes (a reset) has to be pushed into it
  useLayoutEffect(() => {
    if (searchValue === undefined || searchValue === nativeSearchText.current) return;
    nativeSearchText.current = searchValue;
    searchBarRef.current?.setText(searchValue);
  }, [searchValue]);
  const reportSearchText = (text: string) => {
    nativeSearchText.current = text;
    search?.onChangeText(text);
  };
  const trailingMenus = menus ?? [];
  // The Duo's vertical bar never overflows: items that don't fit slide under the workspace tabs,
  // and a Live Activity pushes them down further. More than one tool shares one menu there.
  const groupTrailing =
    usesNativeWorkspaceColumns &&
    isDuoDevice(deviceType) &&
    props.onClose === undefined &&
    (props.actions?.length ?? 0) + trailingMenus.length > 1;
  const actions = groupTrailing ? [] : (props.actions ?? []);
  const visibleMenus: ReadonlyArray<AppBarMenu> = groupTrailing
    ? [
        {
          title: gt`More actions`,
          icon: "ellipsis",
          items: [
            ...(props.actions ?? []).map((action) => ({
              id: action.accessibilityLabel,
              title: action.accessibilityLabel,
              icon: iosIcon(action.icon),
              subtitle: action.subtitle,
              disabled: action.disabled || action.loading,
              selected: action.selected,
              destructive: action.destructive,
              onPress: action.onPress,
            })),
            ...trailingMenus.map((menu) => ({
              id: menu.title,
              title: menu.title,
              icon: iosIcon(menu.icon),
              items: menu.items,
            })),
          ],
        },
      ]
    : trailingMenus;
  if (props.embedded || props.sheet) return null;
  const { title, subtitle } =
    props.titleMenu?.items.length && !groupTrailing
      ? iosThreadMenuTitle(
          props.title,
          props.subtitle ?? "",
          props.titleMenu.paneWidth,
          actions.length + visibleMenus.length,
        )
      : props;
  return (
    <>
      <NativeStackScreenOptions
        optionsVersion={[props.optionsVersion, locale]}
        options={{
          headerShown: true,
          headerBackVisible:
            props.onClose === undefined &&
            splitBack === null &&
            !listBeside &&
            !(props.guardBack && props.onBack),
          // Header options merge, so a guard that ends must turn swipe-back on again.
          ...(props.guardBack !== undefined ? { gestureEnabled: !props.guardBack } : undefined),
          title,
          headerTitleMenu: props.titleMenu?.items,
          unstable_headerSubtitle: subtitle || undefined,
          // Always set, so a header that drops the accent goes back to the system style.
          headerSubtitleStyle: props.subtitleAccent
            ? { color: colors["--color-primary-text"], fontSize: 13 }
            : undefined,
          ...(props.matchSearchSurface
            ? { contentStyle: { backgroundColor: themeVariables["--color-sheet-solid"] } }
            : undefined),
          ...(search
            ? {
                headerSearchBarOptions: {
                  placeholder: search.placeholder,
                  ref: searchBarRef,
                  onChangeText: ({ nativeEvent }) => reportSearchText(nativeEvent.text),
                  onCancelButtonPress: () => reportSearchText(""),
                  onSearchButtonPress: search.onSubmit,
                },
              }
            : props.search === null
              ? { headerSearchBarOptions: undefined }
              : undefined),
        }}
      />
      {props.onClose ? (
        <Toolbar placement="left">
          <Toolbar.Button
            icon="xmark"
            accessibilityLabel={props.closeAccessibilityLabel ?? gt`Close`}
            onPress={props.onClose}
          />
        </Toolbar>
      ) : rootBack || splitBack || sidebarToggle ? (
        <Toolbar placement="left">
          {rootBack ? (
            <Toolbar.Button
              accessibilityLabel={gt`Back`}
              icon="chevron.left"
              onPress={rootBack}
              separateBackground
            />
          ) : null}
          {splitBack ? <Toolbar.Button {...splitBack} /> : null}
          {sidebarToggle ? (
            <Toolbar.Button
              axisBehavior={usesNativeWorkspaceColumns ? "horizontalOnly" : undefined}
              accessibilityLabel={sidebarToggle.accessibilityLabel}
              icon={sidebarToggle.icon}
              onPress={sidebarToggle.onPress}
              separateBackground={splitBack ? splitBack.separateBackground : true}
            />
          ) : null}
        </Toolbar>
      ) : null}
      {actions.length ||
      visibleMenus.length ||
      props.trailing ||
      props.confirm ||
      closeInspector ? (
        <Toolbar placement="right">
          {actions.map(({ loading, ...action }) =>
            loading ? (
              <Toolbar.Custom key={action.accessibilityLabel}>
                <View
                  accessibilityLabel={action.accessibilityLabel}
                  className="size-9 items-center justify-center"
                >
                  <AppActivityIndicator color={action.tintColor} />
                </View>
              </Toolbar.Custom>
            ) : (
              <Toolbar.Button
                key={action.accessibilityLabel}
                {...action}
                icon={iosIcon(action.icon)}
                separateBackground={action.separateBackground ?? true}
              />
            ),
          )}
          {visibleMenus.map(createNativeHeaderMenu)}
          {props.trailing}
          {props.confirm?.loading ? (
            <Toolbar.Custom>
              <View
                className="size-11 items-center justify-center"
                accessible
                accessibilityLabel={props.confirm.label}
                accessibilityState={{ busy: true }}
              >
                <AppActivityIndicator colorClassName="accent-prominent-action" />
              </View>
            </Toolbar.Custom>
          ) : props.confirm ? (
            <Toolbar.Button
              icon={props.confirm.forward ? "arrow.right" : "checkmark"}
              variant="prominent"
              visibilityPriority="high"
              tintColor={colors["--color-prominent-action"]}
              accessibilityLabel={props.confirm.label}
              disabled={props.confirm.disabled}
              onPress={props.confirm.onPress}
            />
          ) : null}
          {closeInspector ? (
            <Toolbar.Button
              accessibilityLabel={gt`Close inspector`}
              icon="xmark"
              onPress={closeInspector}
              separateBackground
            />
          ) : null}
        </Toolbar>
      ) : null}
    </>
  );
}

export type {
  AppBarAction,
  AppBarConfirm,
  AppBarMenu,
  AppBarMenuItem,
  AppBarProps,
  AppBarSearch,
} from "./AppBar.types";
