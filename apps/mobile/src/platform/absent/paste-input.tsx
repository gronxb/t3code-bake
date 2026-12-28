import { BrowserImagePasteContext } from "../browser-text-paste";
import { View, type ViewProps } from "../views";

export type PasteEventPayload =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "images"; readonly uris: ReadonlyArray<string | Blob> }
  | { readonly type: "unsupported" };
/** Browser inputs expose clipboard images. Native inputs still handle text only. */
export function TextInputWrapper({
  canAttach = true,
  onPaste,
  ...props
}: ViewProps & {
  readonly canAttach?: boolean;
  readonly onPaste?: (payload: PasteEventPayload) => void;
}) {
  return (
    <BrowserImagePasteContext.Provider
      value={canAttach && onPaste ? (uris) => onPaste({ type: "images", uris }) : undefined}
    >
      <View {...props} />
    </BrowserImagePasteContext.Provider>
  );
}
