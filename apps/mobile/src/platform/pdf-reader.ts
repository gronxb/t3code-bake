import type { DefineCustomViewSpec, ViewProps } from "@bake-native/react";
export interface PdfProps extends ViewProps {
  readonly source: { readonly uri: string };
  readonly password?: string;
  readonly initialPage?: number;
  readonly enableAnnotationRendering?: boolean;
  readonly enableDoubleTapZoom?: boolean;
  readonly onPasswordRequired?: (event: { readonly incorrect: boolean }) => void;
  readonly onLinkPress?: (event: { readonly url: string }) => void;
  readonly onError?: () => void;
}

export const pdfReader: DefineCustomViewSpec<PdfProps> = {
  name: "PdfReader",
  serializePayload: (props) => ({
    uri: props.source.uri,
    initialPage: props.initialPage ?? 0,
    password: props.password,
    doubleTapZoom: props.enableDoubleTapZoom ?? false,
    annotations: props.enableAnnotationRendering ?? false,
  }),
  onEvent({ type, detail }, props) {
    if (type === "passwordRequired")
      props.onPasswordRequired?.({ incorrect: detail?.incorrect === true });
    if (type === "linkPress" && typeof detail?.url === "string")
      props.onLinkPress?.({ url: detail.url });
    if (type === "error") props.onError?.();
  },
};
