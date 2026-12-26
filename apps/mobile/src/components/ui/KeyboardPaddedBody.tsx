import type { ReactNode } from "react";
import { KeyboardAvoidingView } from "../../platform/keyboard";

/**
 * Shrinks a page's body above the keyboard, so its last rows can scroll into view and the field that
 * has the focus stays seen. No scroll view of BakeNative does that by itself, on iOS neither.
 */
export function KeyboardPaddedBody(props: { readonly children: ReactNode }) {
  return (
    <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
      {props.children}
    </KeyboardAvoidingView>
  );
}
