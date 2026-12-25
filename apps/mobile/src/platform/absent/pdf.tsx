import type { ViewProps } from "@bake-native/react";

import { AbsentPart } from "./AbsentPart";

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
export default function Pdf(_props: PdfProps) {
  return <AbsentPart name="PDF" />;
}
