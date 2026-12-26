// React Native's Modal with `animationType`. The host opens and closes a modal at once, so its
// content moves here; a closing one stays until its motion is over.
import { useWindowDimensions } from "@bake-native/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { target } from "./host-platform";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "./reanimated";
import { Modal as PlainModal, type ModalProps as PlainModalProps } from "./views";

export interface ModalProps extends PlainModalProps {
  readonly animationType: "slide" | "fade";
}

// Android: catalyst_slide_*.xml and catalyst_fade_*.xml of React Native, 200 ms. iOS: UIKit's cover
// takes half a second and its dissolve less; both numbers are estimates.
const phone = target === "ios";
const MOTION = {
  slide: phone
    ? { duration: 500, easing: Easing.bezier(0.2, 0.8, 0.2, 1) }
    : { duration: 200, easing: (time: number) => (1 - Math.cos(time * Math.PI)) / 2 },
  fade: phone
    ? { duration: 300, easing: Easing.inOut(Easing.quad) }
    : { duration: 200, easing: Easing.in(Easing.quad) },
};

export function Modal({
  animationType,
  visible = true,
  transparent,
  onShow,
  children,
  ...props
}: ModalProps) {
  const [there, setThere] = useState(visible);
  if (visible && !there) setThere(true);
  const progress = useSharedValue(0);
  const shown = useRef(false);
  const open = () => {
    shown.current = true;
    progress.set(withTiming(1, MOTION[animationType]));
    onShow?.();
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the motion of a closing modal, or of one that opens again before it was closed
  useLayoutEffect(() => {
    if (!shown.current) return;
    progress.set(
      withTiming(visible ? 1 : 0, MOTION[animationType], (finished) => {
        if (!finished || visible) return;
        shown.current = false;
        setThere(false);
      }),
    );
  }, [animationType, progress, visible]);
  return (
    <PlainModal {...props} transparent visible={there} onShow={open}>
      <Moving
        slides={animationType === "slide"}
        progress={progress}
        color={transparent ? "transparent" : "#ffffff"}
        closing={!visible}
      >
        {children}
      </Moving>
    </PlainModal>
  );
}

function Moving(props: {
  readonly slides: boolean;
  readonly progress: SharedValue<number>;
  readonly color: string;
  readonly closing: boolean;
  readonly children: ReactNode;
}) {
  const { slides, progress } = props;
  const { height } = useWindowDimensions();
  const style = useAnimatedStyle(() =>
    slides
      ? { transform: [{ translateY: (1 - progress.value) * height }] }
      : { opacity: progress.value },
  );
  return (
    <Animated.View
      pointerEvents={props.closing ? "none" : "auto"}
      style={[{ flex: 1, backgroundColor: props.color }, style]}
    >
      {props.children}
    </Animated.View>
  );
}
