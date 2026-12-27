import type { StyleProp, ViewStyle } from "@bake-native/react";
import { View } from "./views";
import { useImperativeHandle, useState, type ReactNode, type Ref } from "react";

import { Gesture, GestureDetector, usePanGesture, type AnyGesture } from "./gestures";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from "./reanimated";
import { withClampedSpring, type SpringConfig } from "./motion-values";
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
  readonly animationOptions?: SpringConfig;
  readonly enableTrackpadTwoFingerGesture?: boolean;
  readonly simultaneousWith?: AnyGesture;
  readonly renderLeftActions?: RenderActions;
  readonly renderRightActions?: RenderActions;
  // The names are the library's: an opening row tells the way it moves, a closing one the side it was
  // open to. Moved left it opens as "left" and closes as "right".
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
  const leftWidth = useSharedValue(0);
  const rightWidth = useSharedValue(0);
  // Where the row rests or goes to: open to the right (1), to the left (-1), or closed (0).
  const side = useSharedValue(0);
  const [openSide, setOpenSide] = useState(0);
  const dragging = useSharedValue(false);
  const pressedRow = useSharedValue(false);
  // The side at the start of a move whose end is not told yet.
  const endsFrom = useSharedValue<number | null>(null);
  const leftProgress = useDerivedValue(() =>
    leftWidth.value === 0 ? 0 : Math.max(0, translation.value / leftWidth.value),
  );
  const rightProgress = useDerivedValue(() =>
    rightWidth.value === 0 ? 0 : Math.max(0, -translation.value / rightWidth.value),
  );
  const friction = props.friction ?? 1;

  const rest = (to: number) => {
    side.set(to);
    setOpenSide(to);
  };
  /** `silent` tells only the end of an earlier move that this one took over. */
  const settle = (to: number, velocity = 0, silent = false) => {
    const from = side.value;
    const told = silent ? endsFrom.value : from;
    endsFrom.set(told);
    const way = to > 0 ? SwipeDirection.RIGHT : SwipeDirection.LEFT;
    const wasOpen = (start: number) => (start > 0 ? SwipeDirection.LEFT : SwipeDirection.RIGHT);
    if (!silent) {
      if (to === 0) props.onSwipeableWillClose?.(wasOpen(from));
      else props.onSwipeableWillOpen?.(way);
    }
    rest(Math.sign(to));
    translation.set(
      withClampedSpring(to, { velocity, ...props.animationOptions }, (finished) => {
        if (!finished || told === null) return;
        endsFrom.set(null);
        if (to === 0) props.onSwipeableClose?.(wasOpen(told));
        else props.onSwipeableOpen?.(way);
      }),
    );
  };
  const methods: SwipeableMethods = {
    close: () => settle(0),
    openLeft: () => settle(leftWidth.value),
    openRight: () => settle(-rightWidth.value),
    reset: () => {
      translation.set(0);
      endsFrom.set(null);
      rest(0);
    },
  };
  useImperativeHandle(ref, () => methods);

  const restingPlace = () =>
    side.value > 0 ? leftWidth.value : side.value < 0 ? -rightWidth.value : 0;
  const pan = usePanGesture({
    enabled: props.enabled,
    activeOffsetX: [props.dragOffsetFromRight ?? -10, props.dragOffsetFromLeft ?? 10],
    failOffsetY: props.failOffsetY,
    onUpdate: ({ translationX }) => {
      if (translationX === 0 && !dragging.value) return;
      if (!dragging.value && side.value === 0)
        props.onSwipeableOpenStartDrag?.(
          translationX > 0 ? SwipeDirection.RIGHT : SwipeDirection.LEFT,
        );
      dragging.set(true);
      translation.set(
        swipeOffset(restingPlace() + translationX / friction, {
          left: props.renderLeftActions ? leftWidth.value : 0,
          right: props.renderRightActions ? rightWidth.value : 0,
          overshootLeft: props.overshootLeft ?? leftWidth.value > 0,
          overshootRight: props.overshootRight ?? rightWidth.value > 0,
          friction: props.overshootFriction ?? 1,
        }),
      );
    },
    onDeactivate: ({ translationX, velocityX, canceled }) => {
      if (props.onSwipeableRelease?.(translation, canceled)) return;
      if (canceled) {
        settle(restingPlace(), 0, true);
        return;
      }
      const to = swipeEnd({ translationX, velocityX }, side.value, {
        left: leftWidth.value,
        right: rightWidth.value,
        friction,
        leftThreshold: props.leftThreshold ?? leftWidth.value / 2,
        rightThreshold: props.rightThreshold ?? rightWidth.value / 2,
      });
      settle(to, velocityX / friction);
    },
    onFinalize: () => dragging.set(false),
  });
  // A tap on an open row closes it and does nothing else.
  const tap = Gesture.Tap()
    .enabled(openSide !== 0)
    .onEnd(() => {
      if (pressedRow.value && side.value !== 0) settle(0);
    });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: translation.value }] }));

  return (
    <GestureDetector gesture={Gesture.Exclusive(pan, tap)}>
      <View style={[{ overflow: "hidden" }, props.containerStyle]}>
        {props.renderLeftActions ? (
          <Side
            end={false}
            open={openSide > 0}
            onPress={() => pressedRow.set(false)}
            onWidth={(width) => leftWidth.set(width)}
          >
            {props.renderLeftActions(leftProgress as SharedValue<number>, translation, methods)}
          </Side>
        ) : null}
        {props.renderRightActions ? (
          <Side
            end
            open={openSide < 0}
            onPress={() => pressedRow.set(false)}
            onWidth={(width) => rightWidth.set(width)}
          >
            {props.renderRightActions(rightProgress as SharedValue<number>, translation, methods)}
          </Side>
        ) : null}
        <Animated.View style={[slide, props.childrenContainerStyle]}>
          {props.children}
          {openSide === 0 ? null : (
            <View
              aria-hidden
              style={{ position: "absolute", inset: 0 }}
              onPointerDown={() => pressedRow.set(true)}
            />
          )}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

function Side(props: {
  readonly end: boolean;
  readonly open: boolean;
  readonly onPress: () => void;
  readonly onWidth: (width: number) => void;
  readonly children: ReactNode;
}) {
  return (
    <View
      pointerEvents={props.open ? "auto" : "none"}
      onPointerDown={props.onPress}
      style={{
        position: "absolute",
        inset: 0,
        flexDirection: "row",
        justifyContent: props.end ? "flex-end" : "flex-start",
      }}
    >
      {/* As in the library an action stands in a row, so it is as high as the row that uncovers it. */}
      <View
        style={{ flexDirection: props.end ? "row-reverse" : "row" }}
        onLayout={(event) => props.onWidth(event.nativeEvent.layout.width)}
      >
        {props.children}
      </View>
    </View>
  );
}
