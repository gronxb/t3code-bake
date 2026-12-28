import { submitOnKey } from "@bake-native/core/host";
import type { TextInputProps as HostTextInputProps } from "@bake-native/react";

type FieldKey = Parameters<NonNullable<HostTextInputProps["onKeyDown"]>>[0] & {
  readonly nativeEvent?: { readonly isComposing?: boolean };
  readonly currentTarget?: HTMLInputElement | HTMLTextAreaElement;
};

export function browserSubmitProps(props: {
  readonly multiline?: boolean;
  readonly submitBehavior?: "submit" | "blurAndSubmit" | "newline";
  readonly blurOnSubmit?: boolean;
  readonly onKeyDown?: HostTextInputProps["onKeyDown"];
  readonly onSubmitEditing?: (event: { nativeEvent: { text: string } }) => void;
}) {
  const { multiline, submitBehavior, blurOnSubmit, onKeyDown, onSubmitEditing } = props;
  if (!onSubmitEditing && !submitBehavior && blurOnSubmit !== true) return undefined;
  const blur = blurOnSubmit ?? !multiline;
  const behavior = submitBehavior ?? (blur ? "blurAndSubmit" : multiline ? "newline" : "submit");
  if (multiline && behavior === "newline") return { onSubmitEditing: undefined };

  // The host also handles Enter on single-line fields. Give it just one key handler
  // so an IME confirmation cannot fall through to a second submit.
  return {
    onSubmitEditing: undefined,
    onKeyDown(event: FieldKey) {
      onKeyDown?.(event);
      // React exposes the IME flag on the underlying browser event.
      if (event.nativeEvent?.isComposing || !event.preventDefault) return;
      const field = event.currentTarget;
      submitOnKey(event as NonNullable<Parameters<typeof submitOnKey>[0]>, (text) => {
        onSubmitEditing?.({ nativeEvent: { text } });
        if (behavior !== "submit") field?.blur();
      });
    },
  };
}
