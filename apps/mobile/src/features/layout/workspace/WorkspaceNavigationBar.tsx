// Upstream draws these three bars in Kotlin (T3WorkspaceNavigationModule); the sizes and the
// motion are the ones of that file.
import { Pressable, Text, View } from "../../../platform/views";
import { useEffect, useState } from "react";

import { useHardwareBack } from "../../../lib/backHandler";
import { Icon, type VectorDrawable } from "../../../platform/compose";
import Animated, {
  Easing,
  interpolate,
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
const ITEM_HEIGHT = 48;
const ICON_SIZE = 24;
const TIMING = { duration: 300, easing: Easing.out(Easing.cubic) };
const SHADOW = "shadow-[0px_3px_5px_-1px_rgba(0,0,0,0.2),0px_6px_10px_0px_rgba(0,0,0,0.14)]";
const LOW_SHADOW = "shadow-[0px_1px_3px_1px_rgba(0,0,0,0.15),0px_1px_2px_0px_rgba(0,0,0,0.3)]";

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
            style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", gap: 4 }}
          >
            <View
              style={{
                width: 64,
                height: 32,
                borderRadius: 16,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: selected ? props.indicatorColor : "transparent",
              }}
            >
              <Icon source={ICONS[tab]} size={ICON_SIZE} tint={tint} />
            </View>
            <Text
              className="font-t3-medium"
              numberOfLines={1}
              style={{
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

function FloatingTabs(props: WorkspaceNavigationBarProps) {
  return (
    <View style={{ flex: 1, padding: 8 }}>
      <View
        accessibilityRole="tablist"
        className={SHADOW}
        style={{
          flex: 1,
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

/** One surface that widens in place over the list, from its icons to icons with labels. */
function Rail(props: WorkspaceNavigationBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const progress = useSharedValue(0);
  const { onOverlayChange } = props;
  const toggle = (next: boolean) => {
    setExpanded(next);
    if (next) setOverlay(true);
    progress.set(
      withTiming(next ? 1 : 0, TIMING, (finished) => {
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
    width: interpolate(progress.value, [0, 1], [RAIL_WIDTH, EXPANDED_RAIL_WIDTH]),
    borderTopRightRadius: 16 * progress.value,
    borderBottomRightRadius: 16 * progress.value,
  }));
  const item = useAnimatedStyle(() => ({
    width: interpolate(progress.value, [0, 1], [ITEM_HEIGHT, EXPANDED_RAIL_WIDTH - RAIL_INSET * 2]),
  }));
  const label = useAnimatedStyle(() => ({ opacity: Math.max(0, (progress.value - 0.5) / 0.5) }));
  const shade = useAnimatedStyle(() => ({ opacity: 0.32 * progress.value }));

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
          className="font-t3-medium"
          numberOfLines={1}
          style={{ color: tint, fontSize: 14 * props.textScale, lineHeight: 20 * props.textScale }}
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
        className={overlay ? SHADOW : undefined}
        style={[
          {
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
            className={LOW_SHADOW}
            style={{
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
