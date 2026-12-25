import {
  Keyboard,
  KeyboardAvoidingView as HostKeyboardAvoidingView,
  KeyboardController as HostKeyboardController,
  KeyboardStickyView as HostKeyboardStickyView,
  useKeyboardState as useHostKeyboardState,
  type KeyboardAvoidingViewProps,
  type KeyboardStickyViewProps,
} from "@bake-native/react";
import { useLayoutEffect, type ReactNode } from "react";

import { useSharedValue, type SharedValue } from "./reanimated";

/**
 * Engine gap (#1170): a positioned box inside, such as a scroll view, stays where it was when the
 * keyboard moves this view, unless this view has a z-index.
 */
export function KeyboardStickyView({ style, ...props }: KeyboardStickyViewProps) {
  return <HostKeyboardStickyView {...props} style={[{ position: "relative", zIndex: 0 }, style]} />;
}

export const KeyboardEvents = Keyboard;

export const KeyboardController = {
  isVisible: () => HostKeyboardController.isVisible(),
  async dismiss(_options?: { readonly animated?: boolean }): Promise<void> {
    HostKeyboardController.dismiss();
  },
};

export interface KeyboardState {
  readonly isVisible: boolean;
  readonly height: number;
}

export function useKeyboardState(): KeyboardState;
export function useKeyboardState<T>(select: (state: KeyboardState) => T): T;
export function useKeyboardState<T>(select?: (state: KeyboardState) => T): T | KeyboardState {
  const { visible, height } = useHostKeyboardState();
  const state = { isVisible: visible, height };
  return select ? select(state) : state;
}

/** The host measures the view itself, so upstream's `automaticOffset` needs no value here. */
export function KeyboardAvoidingView({
  automaticOffset: _automaticOffset,
  collapsable: _collapsable,
  ...props
}: KeyboardAvoidingViewProps & {
  readonly automaticOffset?: boolean;
  readonly collapsable?: boolean;
}) {
  return <HostKeyboardAvoidingView {...props} />;
}

export function KeyboardProvider(props: {
  readonly children: ReactNode;
  readonly statusBarTranslucent?: boolean;
}) {
  return props.children;
}

/** Upstream's animated keyboard frame. BakeNative tells the end of the move, so the values step. */
export function useReanimatedKeyboardAnimation(): {
  readonly height: SharedValue<number>;
  readonly progress: SharedValue<number>;
} {
  const { visible, height: shown } = useHostKeyboardState();
  const height = useSharedValue(0);
  const progress = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- passes the host's keyboard state to shared values
  useLayoutEffect(() => {
    height.set(visible ? -shown : 0);
    progress.set(visible ? 1 : 0);
  }, [height, progress, shown, visible]);
  return { height, progress };
}
