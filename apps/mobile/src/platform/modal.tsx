// React Native's Modal with `animationType`. The host opens and closes a modal at once, so its
// content moves here; a closing one stays until its motion is over.
import { useWindowDimensions } from "@bake-native/react";
import { createContext, use, useLayoutEffect, useRef, useState, type ReactNode } from "react";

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
  /** `UntilClosed` does not wait for this one: taking it away stops its work. */
  readonly closesAtOnce?: boolean;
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

/** What a modal inside `UntilClosed` hears and tells. */
interface Leaving {
  readonly leaving: boolean;
  /** A modal is there; the returned function says that it is gone. */
  readonly enter: () => () => void;
}
class OpenModals {
  private count = 0;
  constructor(private readonly gone: () => void) {}
  readonly enter = () => {
    this.count += 1;
    return () => {
      this.count -= 1;
      this.leave();
    };
  };
  leave() {
    if (this.count === 0) this.gone();
  }
}
const LeavingContext = createContext<Leaving | null>(null);

/**
 * The system moves a modal away also when its component is taken out of the tree. Here the last
 * children stay until the modal in them has closed; without a modal they go at once.
 */
export function UntilClosed(props: { readonly children: ReactNode }) {
  const children = props.children || null;
  const [held, setHeld] = useState(children);
  if (children && children !== held) setHeld(children);
  const [modals] = useState(() => new OpenModals(() => setHeld(null)));
  const leaving = children === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only now is it known whether a modal is there to wait for
  useLayoutEffect(() => {
    if (leaving) modals.leave();
  }, [leaving, modals]);
  return (
    <LeavingContext value={{ leaving, enter: modals.enter }}>{children ?? held}</LeavingContext>
  );
}

export function Modal({
  animationType,
  visible: wanted = true,
  transparent,
  closesAtOnce,
  onShow,
  children,
  ...props
}: ModalProps) {
  const context = use(LeavingContext);
  const around = closesAtOnce ? null : context;
  const visible = wanted && around?.leaving !== true;
  const [there, setThere] = useState(visible);
  if (visible && !there) setThere(true);
  const progress = useSharedValue(0);
  const shown = useRef(false);
  const open = () => {
    shown.current = true;
    progress.set(withTiming(1, MOTION[animationType]));
    onShow?.();
  };
  const enter = around?.enter;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells UntilClosed how long this modal is on the screen
  useLayoutEffect(() => (there ? enter?.() : undefined), [enter, there]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the motion of a closing modal, or of one that opens again before it was closed
  useLayoutEffect(() => {
    if (!shown.current) {
      // Closed before the host showed it: nothing has to move away.
      if (!visible) setThere(false);
      return;
    }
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
