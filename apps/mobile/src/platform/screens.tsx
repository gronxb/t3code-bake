// The parts of react-native-screens that upstream names itself: a sheet over the whole window, and
// UIKit pieces that exist only in the iOS look.
import {
  Keyboard,
  Pressable,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from "@bake-native/react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { box } from "./box";
import { GestureDetector, usePanGesture } from "./gestures";
import { Platform } from "./host-platform";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "./reanimated";
import { useSafeAreaInsets } from "./safe-area";
import { sheetHeightAfterDrag, sheetHeights } from "./sheet-detents";
import { Modal } from "./views";

export interface FormSheetProps {
  readonly isOpen: boolean;
  readonly children?: ReactNode;
  /** Parts of the window's height where the sheet may rest, in rising order. */
  readonly detents?: ReadonlyArray<number> | "fitToContents";
  readonly initialDetentIndex?: number;
  readonly prefersGrabberVisible?: boolean;
  readonly preferredCornerRadius?: number;
  readonly preventNativeDismiss?: boolean;
  readonly onNativeDismissPrevented?: () => void;
  readonly nativeContainerStyle?: StyleProp<ViewStyle>;
  readonly onDidAppear?: () => void;
  readonly onDismiss?: () => void;
  readonly onNativeDismiss?: () => void;
  readonly scrollEdgeEffects?: unknown;
}

// Material 3: a modal bottom sheet is at most 640 wide, and centered in a wider window.
const MAX_WIDTH = 640;
const IOS = Platform.OS === "ios";
const SETTLE = { duration: 280, easing: Easing.out(Easing.cubic) };
// react-native-screens moves its Android sheet in 250 ms, on the curve that Android moves values on.
const TIMING = IOS
  ? SETTLE
  : { duration: 250, easing: (t: number) => (1 - Math.cos(Math.PI * t)) / 2 };
/** How dark the page behind an open sheet gets. */
const SHADE = 0.3;

export function FormSheet(props: FormSheetProps) {
  const [mounted, setMounted] = useState(props.isOpen);
  if (props.isOpen && !mounted) setMounted(true);
  return mounted ? <OpenSheet {...props} onGone={() => setMounted(false)} /> : null;
}

function OpenSheet({
  isOpen,
  detents = [0.9],
  initialDetentIndex = 0,
  prefersGrabberVisible = false,
  preferredCornerRadius = IOS ? 12 : 28,
  preventNativeDismiss = false,
  onGone,
  ...props
}: FormSheetProps & { readonly onGone: () => void }) {
  const window = useWindowDimensions();
  const { top: topInset } = useSafeAreaInsets();
  // The highest sheet of iOS leaves the status bar and an edge of the page free.
  const heights = sheetHeights(detents, IOS ? window.height - topInset - 10 : window.height);
  const [detent, setDetent] = useState(Math.min(initialDetentIndex, heights.length - 1));
  const height = heights[Math.min(detent, heights.length - 1)]!;
  const visible = useSharedValue(0);
  const dragged = useSharedValue(0);
  const leaving = useRef(false);

  const leave = (byUser: boolean) => {
    if (leaving.current) return;
    leaving.current = true;
    Keyboard.dismiss();
    visible.set(
      withTiming(0, TIMING, () => {
        onGone();
        if (byUser) props.onNativeDismiss?.();
        else props.onDismiss?.();
      }),
    );
  };
  const askToLeave = () => {
    if (preventNativeDismiss) props.onNativeDismissPrevented?.();
    else leave(true);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the sheet in, and out when its owner closes it
  useEffect(() => {
    if (isOpen) {
      leaving.current = false;
      visible.set(withTiming(1, TIMING, () => props.onDidAppear?.()));
    } else leave(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- only opening and closing start a move
  }, [isOpen]);

  const pan = usePanGesture({
    activeOffsetY: [-6, 6],
    onUpdate: ({ translationY }) => dragged.set(translationY),
    onDeactivate: ({ translationY, velocityY }) => {
      const next = sheetHeightAfterDrag(heights, detent, translationY, velocityY);
      if (next === "close") {
        if (preventNativeDismiss) dragged.set(withTiming(0, SETTLE));
        askToLeave();
        return;
      }
      dragged.set(translationY + heights[next]! - height);
      setDetent(next);
      dragged.set(withTiming(0, SETTLE));
    },
  });
  const top = heights.at(-1)!;
  // The sheet is as high as its highest detent and hangs below the window, so a drag moves it only.
  const place = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: Math.max(0, top - height + dragged.value + (1 - visible.value) * height),
      },
    ],
  }));
  // The page gets light again while the sheet is pulled below its lowest place.
  const lowest = heights[0]!;
  const shade = useAnimatedStyle(() => ({
    opacity: SHADE * visible.value * Math.min(1, Math.max(0, height - dragged.value) / lowest),
  }));

  return (
    <Modal transparent visible onRequestClose={askToLeave}>
      <Animated.View
        style={[{ position: "absolute", inset: 0, backgroundColor: "#000000" }, shade]}
      >
        <Pressable accessible={false} style={{ flex: 1 }} onPress={askToLeave} />
      </Animated.View>
      <Animated.View
        style={[
          {
            position: "absolute",
            bottom: 0,
            left: Math.max(0, (window.width - MAX_WIDTH) / 2),
            width: Math.min(window.width, MAX_WIDTH),
            height: top,
            borderTopLeftRadius: preferredCornerRadius,
            borderTopRightRadius: preferredCornerRadius,
            overflow: "hidden",
          },
          props.nativeContainerStyle,
          place,
        ]}
      >
        <View style={{ height }}>
          {props.children}
          {prefersGrabberVisible ? (
            <View
              className="absolute top-1.5 h-1 w-9 self-center rounded-full bg-foreground/25"
              style={{ pointerEvents: "none" }}
            />
          ) : null}
          <GestureDetector gesture={pan}>
            <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 20 }} />
          </GestureDetector>
        </View>
      </Animated.View>
    </Modal>
  );
}

/** Content over everything in the window. */
export function FullWindowOverlay(props: {
  readonly children?: ReactNode;
  readonly unstable_accessibilityContainerViewIsModal?: boolean;
}) {
  return (
    <Modal transparent visible>
      <View style={{ position: "absolute", inset: 0 }}>{props.children}</View>
    </Modal>
  );
}

/** Tells UIKit which scroll view a bar belongs to. Here a bar is a plain view above the content. */
export function ScrollViewMarker({
  scrollEdgeEffects: _scrollEdgeEffects,
  ...props
}: ViewProps & { readonly scrollEdgeEffects?: unknown }) {
  return <View {...props} className={box(props.className)} />;
}

export interface SearchBarCommands {
  focus(): void;
  blur(): void;
  clearText(): void;
  setText(text: string): void;
  setActive(active: boolean): void;
  cancelSearch(): void;
}
/** The search field of a page's bar. It keeps its own text; its owner changes that with `setText`. */
export interface SearchBarOptions {
  readonly ref?: RefObject<SearchBarCommands | null>;
  readonly placeholder?: string;
  readonly autoFocus?: boolean;
  readonly cancelButtonHidden?: boolean;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  readonly onChangeText?: (event: { readonly nativeEvent: { readonly text: string } }) => void;
  readonly onSearchButtonPress?: () => void;
  readonly onCancelButtonPress?: () => void;
}
