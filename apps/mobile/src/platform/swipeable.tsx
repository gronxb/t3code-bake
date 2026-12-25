import type { StyleProp, ViewStyle } from "@bake-native/react";
import { View } from "./views";
import { useImperativeHandle, type ReactNode, type Ref } from "react";

import { GestureDetector, usePanGesture, type AnyGesture } from "./gestures";
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from "./reanimated";
import { withTiming } from "./motion-values";
import { swipeEnd, swipeOffset } from "./swipe-row";

export const SwipeDirection = { LEFT: "left", RIGHT: "right" } as const;
type Direction = (typeof SwipeDirection)[keyof typeof SwipeDirection];

export interface SwipeableMethods {
  close(): void;
  openLeft(): void;
  openRight(): void;
  reset(): void;
}
type RenderActions = (
  progress: SharedValue<number>,
  translation: SharedValue<number>,
  methods: SwipeableMethods,
) => ReactNode;

export interface SwipeableProps {
  readonly ref?: Ref<SwipeableMethods>;
  readonly children?: ReactNode;
  readonly enabled?: boolean;
  readonly friction?: number;
  readonly leftThreshold?: number;
  readonly rightThreshold?: number;
  readonly overshootLeft?: boolean;
  readonly overshootRight?: boolean;
  readonly overshootFriction?: number;
  readonly dragOffsetFromLeft?: number;
  readonly dragOffsetFromRight?: number;
  readonly failOffsetY?: [number, number];
  readonly containerStyle?: StyleProp<ViewStyle>;
  readonly childrenContainerStyle?: StyleProp<ViewStyle>;
  readonly animationOptions?: unknown;
  readonly enableTrackpadTwoFingerGesture?: boolean;
  readonly simultaneousWith?: AnyGesture;
  readonly renderLeftActions?: RenderActions;
  readonly renderRightActions?: RenderActions;
  readonly onSwipeableOpenStartDrag?: (direction: Direction) => void;
  readonly onSwipeableWillOpen?: (direction: Direction) => void;
  readonly onSwipeableOpen?: (direction: Direction) => void;
  readonly onSwipeableWillClose?: (direction: Direction) => void;
  readonly onSwipeableClose?: (direction: Direction) => void;
  /** True keeps the row where it was let go: its owner takes over. */
  readonly onSwipeableRelease?: (translation: SharedValue<number>, canceled: boolean) => boolean;
}

/** A row that uncovers actions at its sides when it is dragged. */
export default function Swipeable({ ref, ...props }: SwipeableProps) {
  const translation = useSharedValue(0);
  const progress = useSharedValue(0);
  const start = useSharedValue(0);
  const leftWidth = useSharedValue(0);
  const rightWidth = useSharedValue(0);

  const move = (to: number) => {
    translation.set(to);
    const width = to > 0 ? leftWidth.value : rightWidth.value;
    progress.set(width === 0 ? 0 : Math.abs(to) / width);
  };
  const settle = (to: number) => {
    const from = translation.value;
    const direction = (to === 0 ? from : to) > 0 ? SwipeDirection.LEFT : SwipeDirection.RIGHT;
    if (to === 0) props.onSwipeableWillClose?.(direction);
    else props.onSwipeableWillOpen?.(direction);
    progress.set(to === 0 ? 0 : 1);
    translation.set(
      withTiming(to, { duration: 200 }, (finished) => {
        if (!finished) return;
        if (to === 0) props.onSwipeableClose?.(direction);
        else props.onSwipeableOpen?.(direction);
      }),
    );
  };
  const methods: SwipeableMethods = {
    close: () => settle(0),
    openLeft: () => settle(leftWidth.value),
    openRight: () => settle(-rightWidth.value),
    reset: () => {
      translation.stop();
      move(0);
    },
  };
  useImperativeHandle(ref, () => methods);

  const pan = usePanGesture({
    enabled: props.enabled,
    activeOffsetX: [props.dragOffsetFromRight ?? -10, props.dragOffsetFromLeft ?? 10],
    failOffsetY: props.failOffsetY,
    onBegin: () => {
      start.set(translation.value);
    },
    onUpdate: ({ translationX }) => {
      if (translation.value === 0 && translationX !== 0)
        props.onSwipeableOpenStartDrag?.(
          translationX > 0 ? SwipeDirection.LEFT : SwipeDirection.RIGHT,
        );
      move(
        swipeOffset(start.value + translationX / (props.friction ?? 1), {
          left: props.renderLeftActions ? leftWidth.value : 0,
          right: props.renderRightActions ? rightWidth.value : 0,
          overshootLeft: props.overshootLeft ?? leftWidth.value > 0,
          overshootRight: props.overshootRight ?? rightWidth.value > 0,
          friction: props.overshootFriction ?? 1,
        }),
      );
    },
    onDeactivate: ({ velocityX, canceled }) => {
      if (props.onSwipeableRelease?.(translation, canceled)) return;
      settle(
        swipeEnd(canceled ? 0 : translation.value, start.value, velocityX, {
          left: leftWidth.value,
          right: rightWidth.value,
          leftThreshold: props.leftThreshold ?? leftWidth.value / 2,
          rightThreshold: props.rightThreshold ?? rightWidth.value / 2,
        }),
      );
    },
  });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: translation.value }] }));

  return (
    <GestureDetector gesture={pan}>
      <View style={[{ overflow: "hidden" }, props.containerStyle]}>
        {props.renderLeftActions ? (
          <Side end={false} onWidth={(width) => leftWidth.set(width)}>
            {props.renderLeftActions(progress, translation, methods)}
          </Side>
        ) : null}
        {props.renderRightActions ? (
          <Side end onWidth={(width) => rightWidth.set(width)}>
            {props.renderRightActions(progress, translation, methods)}
          </Side>
        ) : null}
        <Animated.View style={[slide, props.childrenContainerStyle]}>
          {props.children}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

function Side(props: {
  readonly end: boolean;
  readonly onWidth: (width: number) => void;
  readonly children: ReactNode;
}) {
  return (
    <View
      style={{
        position: "absolute",
        inset: 0,
        flexDirection: "row",
        justifyContent: props.end ? "flex-end" : "flex-start",
      }}
    >
      <View onLayout={(event) => props.onWidth(event.nativeEvent.layout.width)}>
        {props.children}
      </View>
    </View>
  );
}
