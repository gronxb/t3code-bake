import { View, type ViewProps } from "@bake-native/react";

export type PasteEventPayload =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "images"; readonly uris: Array<string> }
  | { readonly type: "unsupported" };
/** Engine gap: a text input does not tell that a picture was pasted. Pasted text works. */
export function TextInputWrapper({
  onPaste: _onPaste,
  ...props
}: ViewProps & { readonly onPaste?: (payload: PasteEventPayload) => void }) {
  return <View {...props} />;
}
