import { View } from "@bake-native/react";
import { useGT } from "gt-react";
import { createElement, useEffectEvent, useLayoutEffect, useRef } from "react";
import { readPhotoBlob } from "../../../native/file-system/FileSystem.web";
import type { PdfProps } from "../pdf-reader";

export type { PdfProps } from "../pdf-reader";

// PreparedPdfPreview already verified the header. Only expose the cached copy to the
// browser viewer, never the original download URL or its connection parameters.
export default function Pdf({ source, initialPage, style, onError }: PdfProps) {
  const gt = useGT();
  const viewer = useRef<HTMLObjectElement>(null);
  const fail = useEffectEvent(() => onError?.());
  const page =
    initialPage !== undefined && Number.isSafeInteger(initialPage) && initialPage >= 0
      ? initialPage + 1
      : 1;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the browser object URL alive only while the viewer displays this file and page
  useLayoutEffect(() => {
    const element = viewer.current;
    if (!element) return;
    let url: string;
    try {
      const bytes = readPhotoBlob(source.uri);
      url = URL.createObjectURL(bytes.slice(0, bytes.size, "application/pdf"));
    } catch {
      fail();
      return;
    }
    element.data = url + "#page=" + page;
    return () => {
      element.removeAttribute("data");
      URL.revokeObjectURL(url);
    };
  }, [source.uri, page]);

  return (
    <View style={style}>
      {createElement(
        "object",
        {
          ref: viewer,
          type: "application/pdf",
          "aria-label": gt`PDF preview`,
          onError,
          style: { width: "100%", height: "100%", border: 0 },
        },
        gt`This browser cannot display the PDF.`,
      )}
    </View>
  );
}
