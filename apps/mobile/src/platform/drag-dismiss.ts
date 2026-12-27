import { KeyboardController } from "@bake-native/react";
import { useState } from "react";

import { target } from "./host-platform";

/** Hears a finger and a scroll view, and tells the start of a drag: a scroll under a finger that is still down. */
export class DragStart {
  private down = false;
  constructor(private readonly started: () => void) {}
  /** The host takes a drag over with a `pointercancel`, so that one does not end it. */
  readonly pointer = {
    onPointerDown: () => void (this.down = true),
    onPointerUp: () => void (this.down = false),
  };
  readonly scrolled = () => {
    if (!this.down) return;
    this.down = false;
    this.started();
  };
}

/**
 * `keyboardDismissMode="on-drag"`, which React Native does in JavaScript as well. The host does it by
 * itself on iOS, and a desktop has no such keyboard.
 */
export function useDragDismiss(mode: string | undefined): DragStart | undefined {
  const [drag] = useState(() => new DragStart(() => KeyboardController.dismiss()));
  return target === "android" && mode === "on-drag" ? drag : undefined;
}
