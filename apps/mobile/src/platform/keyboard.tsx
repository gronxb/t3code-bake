import {
  Keyboard,
  KeyboardAvoidingView as HostKeyboardAvoidingView,
  KeyboardController as HostKeyboardController,
  KeyboardStickyView,
  useKeyboardState as useHostKeyboardState,
  type KeyboardAvoidingViewProps,
} from "@bake-native/react";
import type { ReactNode } from "react";

export { KeyboardStickyView };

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
