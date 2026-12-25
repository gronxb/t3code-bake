import type { ScreenEntry } from "@bake-native/screens";

export interface StackScreenOptions {
  readonly presentation?: string;
  readonly animation?: string;
  readonly animationDuration?: number;
  readonly animationTypeForReplace?: "push" | "pop";
  readonly gestureEnabled?: boolean;
}

const TEMPLATES: Readonly<Record<string, string>> = {
  none: "none",
  fade: "fade",
  fade_from_bottom: "fadeFromBottom",
  slide_from_right: "slideFromRight",
  slide_from_left: "slideFromLeft",
  slide_from_bottom: "slideFromBottom",
  ios_from_right: "iosFromRight",
  ios_from_left: "iosFromLeft",
};

/**
 * How the host moves a screen in and out, from the navigator's options for it.
 *
 * Engine gap (#1170): UIKit's own back swipe cannot be held, and a screen keeps the movement it
 * came with. The engine's iOS movement looks alike, and its swipe obeys `touch-action`.
 */
export function screenEntry(key: string, options: StackScreenOptions, ios = false): ScreenEntry {
  const presented = options.presentation !== undefined && options.presentation !== "card";
  const template =
    TEMPLATES[options.animation ?? "default"] ??
    (presented ? "slideFromBottom" : ios ? "iosFromRight" : "default");
  const timed = template !== "none" && template !== "default";
  return {
    key,
    template,
    ...(timed &&
      options.animationDuration !== undefined && {
        context: { duration: options.animationDuration },
      }),
    ...(options.animationTypeForReplace && { replaceAnimation: options.animationTypeForReplace }),
  };
}
