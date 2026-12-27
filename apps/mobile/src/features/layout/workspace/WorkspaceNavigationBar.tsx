// Upstream draws these three bars in Kotlin (T3WorkspaceNavigationModule); the sizes and the
// motion are the ones of that file.
import { Pressable, Text, View } from "../../../platform/views";
import { useWindowDimensions } from "@bake-native/react";
import { useEffect, useLayoutEffect, useState } from "react";

import { useHardwareBack } from "../../../lib/backHandler";
import { elevationShadow } from "../../../platform/compose-metrics";
import { FACE, Icon, type VectorDrawable } from "../../../platform/compose";
import Animated, {
  clamp,
  interpolate,
  springTiming,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "../../../platform/reanimated";
import type { AndroidWorkspaceNavigationTab } from "./android-workspace-tabs";

const ICONS: Readonly<Record<AndroidWorkspaceNavigationTab, VectorDrawable>> = {
  threads: require("../../../../assets/icons/navigation/chats.xml"),
  pullRequests: require("../../../../assets/icons/navigation/pull-requests.xml"),
  issues: require("../../../../assets/icons/navigation/issues.xml"),
  workflows: require("../../../../assets/icons/navigation/workflows.xml"),
  usage: require("../../../../assets/icons/navigation/usage.xml"),
  settings: require("../../../../assets/icons/navigation/settings.xml"),
};
const MENU: VectorDrawable = require("../../../../assets/icons/navigation/menu.xml");
const NEW_THREAD: VectorDrawable = require("../../../../assets/icons/navigation/new-thread.xml");

const RAIL_WIDTH = 72;
const EXPANDED_RAIL_WIDTH = 240;
const RAIL_INSET = 12;
const RAIL_ELEVATION = 6;
const ITEM_HEIGHT = 48;
const ICON_SIZE = 24;
// Material's standard motion: the default spring for places, the fast one for the indicator's width,
// and the one without a swing for its colour.
const RAIL_MOTION = springTiming(700, 0.9);
const INDICATOR_MOTION = springTiming(1400, 0.9);
const FADE_MOTION = springTiming(1600, 1);
/** The same spring as a curve of CSS, at most 1.5 % beside it. */
const LABEL_FADE = "transition-[color] duration-[180ms] ease-[cubic-bezier(0.25,0.25,0.15,1)]";
const CENTRED = {
  position: "absolute",
  inset: 0,
  alignItems: "center",
  justifyContent: "center",
} as const;
const LABEL_MEDIUM = { ...FACE, fontWeight: "500", letterSpacing: 0.5 } as const;
const LABEL_LARGE = { ...FACE, fontWeight: "500", letterSpacing: 0.1 } as const;

export interface WorkspaceNavigationBarProps {
  readonly rail: boolean;
  readonly floating: boolean;
  readonly tabs: ReadonlyArray<AndroidWorkspaceNavigationTab>;
  readonly tabTitles: Readonly<Record<string, string>>;
  readonly expandedTabTitles: Readonly<Record<string, string>>;
  readonly newThreadTitle: string;
  readonly selectedTab: AndroidWorkspaceNavigationTab;
  readonly textScale: number;
  readonly newEnabled: boolean;
  readonly safeAreaTop: number;
  readonly safeAreaBottom: number;
  readonly headerHeight: number;
  readonly containerColor: string;
  readonly selectedColor: string;
  readonly indicatorColor: string;
  readonly unselectedColor: string;
  readonly actionColor: string;
  readonly actionContentColor: string;
  readonly onTabSelected: (tab: AndroidWorkspaceNavigationTab) => void;
  readonly onNewThread: () => void;
  readonly onOverlayChange: (overlay: boolean) => void;
}

export function WorkspaceNavigationBar(props: WorkspaceNavigationBarProps) {
  if (props.rail) return <Rail {...props} />;
  return props.floating ? <FloatingTabs {...props} /> : <BottomBar {...props} />;
}

const fullTitle = (props: WorkspaceNavigationBarProps, tab: AndroidWorkspaceNavigationTab) =>
  props.expandedTabTitles[tab] ?? props.tabTitles[tab] ?? tab;

function BottomBar(props: WorkspaceNavigationBarProps) {
  return (
    <View
      accessibilityRole="tablist"
      style={{ flex: 1, flexDirection: "row", gap: 8, backgroundColor: props.containerColor }}
    >
      {props.tabs.map((tab) => {
        const selected = tab === props.selectedTab;
        const tint = selected ? props.selectedColor : props.unselectedColor;
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={props.tabTitles[tab]}
            accessibilityState={{ selected }}
            onPress={() => props.onTabSelected(tab)}
            // Material centres the icon and the label, and leaves the pill's upper edge out of it.
            style={{
              flex: 1,
              minWidth: 0,
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              paddingBottom: 4,
            }}
          >
            <TabIcon
              icon={ICONS[tab]}
              selected={selected}
              color={props.unselectedColor}
              selectedColor={props.selectedColor}
              indicatorColor={props.indicatorColor}
            />
            {/* Engine gap (#1170): the original makes the label smaller, down to 9, until it fits. */}
            <Text
              className={LABEL_FADE}
              numberOfLines={1}
              style={{
                ...LABEL_MEDIUM,
                color: tint,
                fontSize: 12 * props.textScale,
                lineHeight: 16 * props.textScale,
              }}
            >
              {props.tabTitles[tab]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The icon of a tab on its pill, which opens from its middle while the icon changes its colour. */
function TabIcon(props: {
  readonly icon: VectorDrawable;
  readonly selected: boolean;
  readonly color: string;
  readonly selectedColor: string;
  readonly indicatorColor: string;
}) {
  const { selected } = props;
  const size = useSharedValue(selected ? 1 : 0);
  const alpha = useSharedValue(selected ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the motion on the values the host draws
  useLayoutEffect(() => {
    size.set(withTiming(selected ? 1 : 0, INDICATOR_MOTION));
    alpha.set(withTiming(selected ? 1 : 0, FADE_MOTION));
  }, [alpha, selected, size]);
  const pill = useAnimatedStyle(() => ({
    width: 56 * Math.max(0, size.value),
    opacity: alpha.value,
  }));
  // One icon over the other mixes the two colours. At its end the lower one goes, or its edges show.
  const lower = useAnimatedStyle(() => ({ opacity: alpha.value < 1 ? 1 : 0 }));
  const upper = useAnimatedStyle(() => ({ opacity: alpha.value }));
  return (
    <View style={{ width: 56, height: 32 }}>
      <View style={CENTRED}>
        <Animated.View
          style={[{ height: 32, borderRadius: 16, backgroundColor: props.indicatorColor }, pill]}
        />
      </View>
      <Animated.View style={[CENTRED, lower]}>
        <Icon source={props.icon} size={ICON_SIZE} tint={props.color} />
      </Animated.View>
      <Animated.View style={[CENTRED, upper]}>
        <Icon source={props.icon} size={ICON_SIZE} tint={props.selectedColor} />
      </Animated.View>
    </View>
  );
}

function FloatingTabs(props: WorkspaceNavigationBarProps) {
  const window = useWindowDimensions();
  return (
    <View style={{ flex: 1, padding: 8 }}>
      <View
        accessibilityRole="tablist"
        style={{
          flex: 1,
          // The bar stands at the lower edge of the window.
          boxShadow: elevationShadow(6, window.height - props.safeAreaBottom - 40, window),
          flexDirection: "row",
          borderRadius: 999,
          backgroundColor: props.containerColor,
        }}
      >
        {props.tabs.map((tab) => {
          const selected = tab === props.selectedTab;
          return (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityLabel={fullTitle(props, tab)}
              accessibilityState={{ selected }}
              onPress={() => props.onTabSelected(tab)}
              style={{ flex: 1, minWidth: 0, padding: 4 }}
            >
              <View
                style={{
                  flex: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 999,
                  backgroundColor: selected ? props.indicatorColor : "transparent",
                }}
              >
                <Icon
                  source={ICONS[tab]}
                  size={ICON_SIZE * props.textScale}
                  tint={selected ? props.selectedColor : props.unselectedColor}
                />
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const fraction = (progress: number) => clamp(progress, 0, 1);

/** One surface that widens in place over the list, from its icons to icons with labels. */
function Rail(props: WorkspaceNavigationBarProps) {
  const window = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const progress = useSharedValue(0);
  const { onOverlayChange } = props;
  const toggle = (next: boolean) => {
    setExpanded(next);
    if (next) setOverlay(true);
    progress.set(
      withTiming(next ? 1 : 0, RAIL_MOTION, (finished) => {
        if (finished && !next) setOverlay(false);
      }),
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the owner makes room for the open rail
  useEffect(() => onOverlayChange(overlay), [onOverlayChange, overlay]);
  useHardwareBack(expanded, () => {
    toggle(false);
    return true;
  });

  const surface = useAnimatedStyle(() => ({
    // Only the surface follows the spring a little past its end.
    width: RAIL_WIDTH + (EXPANDED_RAIL_WIDTH - RAIL_WIDTH) * Math.max(0, progress.value),
    borderTopRightRadius: 16 * fraction(progress.value),
    borderBottomRightRadius: 16 * fraction(progress.value),
  }));
  const item = useAnimatedStyle(() => ({
    width: interpolate(
      progress.value,
      [0, 1],
      [ITEM_HEIGHT, EXPANDED_RAIL_WIDTH - RAIL_INSET * 2],
      "clamp",
    ),
  }));
  const label = useAnimatedStyle(() => ({ opacity: fraction((progress.value - 0.5) / 0.5) }));
  const shade = useAnimatedStyle(() => ({ opacity: 0.32 * fraction(progress.value) }));

  const row = (icon: VectorDrawable, title: string, tint: string) => (
    <View
      style={{
        height: ITEM_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: (ITEM_HEIGHT - ICON_SIZE) / 2,
        overflow: "hidden",
      }}
    >
      <Icon source={icon} size={ICON_SIZE} tint={tint} />
      <Animated.View aria-hidden style={[{ flexShrink: 0, paddingLeft: 12 }, label]}>
        <Text
          numberOfLines={1}
          style={{
            ...LABEL_LARGE,
            color: tint,
            fontSize: 14 * props.textScale,
            lineHeight: 20 * props.textScale,
          }}
        >
          {title}
        </Text>
      </Animated.View>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {overlay ? (
        <Animated.View
          style={[{ position: "absolute", inset: 0, backgroundColor: "#000000" }, shade]}
        >
          <Pressable
            accessibilityLabel="Close navigation rail"
            style={{ flex: 1 }}
            onPress={() => toggle(false)}
          />
        </Animated.View>
      ) : null}
      <Animated.View
        style={[
          {
            ...(overlay && {
              boxShadow: elevationShadow(RAIL_ELEVATION, window.height / 2, window),
            }),
            height: "100%",
            paddingTop: props.safeAreaTop,
            paddingBottom: props.safeAreaBottom + 12,
            backgroundColor: props.containerColor,
          },
          surface,
        ]}
      >
        <View
          style={{ height: props.headerHeight, paddingLeft: RAIL_INSET, justifyContent: "center" }}
        >
          <Pressable
            accessibilityLabel={expanded ? "Collapse navigation rail" : "Expand navigation rail"}
            accessibilityState={{ expanded }}
            onPress={() => toggle(!expanded)}
            style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            <Icon source={MENU} size={ICON_SIZE} tint={props.unselectedColor} />
          </Pressable>
        </View>
        <Animated.View style={[{ marginLeft: RAIL_INSET, marginTop: 12 }, item]}>
          <Pressable
            accessibilityLabel={props.newThreadTitle}
            disabled={!props.newEnabled}
            onPress={() => {
              toggle(false);
              props.onNewThread();
            }}
            style={{
              boxShadow: elevationShadow(3, props.safeAreaTop + props.headerHeight + 36, window),
              borderRadius: 16,
              backgroundColor: props.actionColor,
              opacity: props.newEnabled ? 1 : 0.4,
            }}
          >
            {row(NEW_THREAD, props.newThreadTitle, props.actionContentColor)}
          </Pressable>
        </Animated.View>
        <View style={{ flex: 1 }} />
        <View accessibilityRole="tablist">
          {props.tabs.map((tab) => {
            const selected = tab === props.selectedTab;
            return (
              <Animated.View key={tab} style={[{ marginLeft: RAIL_INSET, marginBottom: 4 }, item]}>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityLabel={fullTitle(props, tab)}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    toggle(false);
                    props.onTabSelected(tab);
                  }}
                  style={{
                    borderRadius: ITEM_HEIGHT / 2,
                    backgroundColor: selected ? props.indicatorColor : "transparent",
                  }}
                >
                  {row(
                    ICONS[tab],
                    fullTitle(props, tab),
                    selected ? props.selectedColor : props.unselectedColor,
                  )}
                </Pressable>
              </Animated.View>
            );
          })}
        </View>
        <View style={{ flex: 1 }} />
      </Animated.View>
    </View>
  );
}
