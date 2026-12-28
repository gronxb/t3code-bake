/** @jsxImportSource react */
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import {
  Keyboard,
  type KeyboardState as HostKeyboardState,
  type KeyboardStatic,
} from "@bake-native/react";
import { expect, it } from "vite-plus/test";

import { KeyboardController, useKeyboardState } from "../../platform/keyboard";
import { useSoftKeyboardShowing } from "./useSoftKeyboardShowing";

type KeyboardHostPayload = Pick<HostKeyboardState, "state" | "height" | "visible" | "duration">;

interface KeyboardTestBridge {
  readonly _dispatch: (payload: KeyboardHostPayload) => void;
}

function hasKeyboardDispatch(
  keyboard: KeyboardStatic,
): keyboard is KeyboardStatic & KeyboardTestBridge {
  return "_dispatch" in keyboard && typeof keyboard._dispatch === "function";
}

// What the host sends: BakeNative's own keyboard state and events run on it.
function emit(state: "willShow" | "didShow" | "didHide", height: number) {
  const keyboard: KeyboardStatic = Keyboard;
  if (!hasKeyboardDispatch(keyboard)) {
    throw new Error("Expected Keyboard._dispatch test bridge");
  }
  act(() => keyboard._dispatch({ state, height, visible: height > 0, duration: 0 }));
}

function KeyboardState() {
  const { isVisible, height } = useKeyboardState();
  return <output>{JSON.stringify({ isVisible, height })}</output>;
}

function SoftKeyboardShowing() {
  return <output>{String(useSoftKeyboardShowing())}</output>;
}

// BakeNative keeps keyboard state at module scope; every test starts and ends hidden.
function setup() {
  emit("didHide", 0);
  return { [Symbol.dispose]: () => emit("didHide", 0) };
}

function render(element: ReactElement) {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, [Symbol.dispose]: () => act(() => root.unmount()) };
}

// Android's syncKeyboardPosition repairs a nonanimated IME inset change with
// keyboardDidHide then keyboardDidShow, and no keyboardWillShow.
it("reports the keyboard shown after Android repairs the IME inset without keyboardWillShow", () => {
  using _keyboard = setup();
  using screen = render(<KeyboardState />);

  emit("didShow", 376);

  expect({
    isVisible: KeyboardController.isVisible(),
    hook: JSON.parse(screen.container.textContent ?? ""),
  }).toEqual({ isVisible: true, hook: { isVisible: true, height: 376 } });
});

// The bottom navigation unmounts while this hook reports a keyboard, so a stuck value hides it.
it("reports the soft keyboard hidden after Android skips keyboardWillHide", () => {
  using _keyboard = setup();
  using screen = render(<SoftKeyboardShowing />);

  emit("willShow", 376);
  expect(screen.container.textContent).toBe("true");
  emit("didHide", 0);
  expect(screen.container.textContent).toBe("false");
});
