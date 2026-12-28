import { BrowserImagePasteContext } from "../browser-text-paste";
import { View, type ViewProps } from "../views";

export type PasteEventPayload =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "images"; readonly uris: ReadonlyArray<string | Blob> }
  | { readonly type: "unsupported" };
/** Browser inputs expose clipboard images. Native inputs still handle text only. */
export function TextInputWrapper({
  onPaste,
  ...props
}: ViewProps & { readonly onPaste?: (payload: PasteEventPayload) => void }) {
  return (
    <BrowserImagePasteContext.Provider
      value={onPaste ? (uris) => onPaste({ type: "images", uris }) : undefined}
    >
      <View {...props} />
    </BrowserImagePasteContext.Provider>
  );
}
