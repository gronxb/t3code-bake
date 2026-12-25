import { getMessages, msg } from "gt-react";
import { Alert, type AlertButton } from "@bake-native/react";
import { useRef, useState, useSyncExternalStore } from "react";

import { TextInput, View } from "../../platform/views";
import { AppText } from "./AppText";
import { Sheet } from "./Sheet";
import type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";

export type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";

export function alert(...args: Parameters<typeof Alert.alert>): void {
  Alert.alert(...args);
}

export async function choose(title: string, choices: readonly AlertButton[]): Promise<void> {
  const m = await getMessages();
  Alert.alert(title, undefined, [...choices, { text: m(msg("Cancel")), style: "cancel" }]);
}

export async function confirm(request: ConfirmDialogRequest): Promise<void> {
  const m = await getMessages();
  Alert.alert(request.title, request.message, [
    { text: request.cancelText ?? m(msg("Cancel")), style: "cancel", onPress: request.onCancel },
    {
      text: request.confirmText,
      style: request.destructive ? "destructive" : "default",
      onPress: request.onConfirm,
    },
  ]);
}

type Prompt = { readonly id: number; readonly request: TextInputDialogRequest };
let presented: Prompt | null = null;
let nextPromptId = 0;
const listeners = new Set<() => void>();

function present(next: Prompt | null) {
  presented = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Engine gap (#1170): the system alert has no text field, so the prompt is a small sheet.
export function prompt(request: TextInputDialogRequest): void {
  const replaced = presented;
  present({ id: ++nextPromptId, request });
  replaced?.request.onCancel?.();
}

export function Host() {
  const current = useSyncExternalStore(subscribe, () => presented);
  return current ? <PromptSheet key={current.id} {...current} /> : null;
}

function PromptSheet({ id, request }: Prompt) {
  const [value, setValue] = useState(request.initialValue);
  const [open, setOpen] = useState(true);
  const answer = useRef<string | null>(null);
  const confirm = () => {
    answer.current = value;
    setOpen(false);
  };
  return (
    <Sheet
      title={request.title}
      open={open}
      confirm={{ label: request.confirmText, onPress: confirm }}
      onClose={() => {
        // A newer prompt has already told this one that it was cancelled.
        if (presented?.id !== id) return;
        present(null);
        if (answer.current === null) request.onCancel?.();
        else request.onConfirm(answer.current);
      }}
    >
      <View className="gap-3 px-5 py-3">
        {request.message ? (
          <AppText className="text-sm text-foreground-secondary">{request.message}</AppText>
        ) : null}
        <TextInput
          autoFocus
          accessibilityLabel={request.title}
          className="min-h-11 rounded-xl border border-input-border bg-input px-3 text-base text-foreground"
          defaultValue={request.initialValue}
          onChangeText={setValue}
          onSubmitEditing={confirm}
          placeholder={request.placeholder}
          returnKeyType="done"
          selectTextOnFocus
        />
      </View>
    </Sheet>
  );
}
