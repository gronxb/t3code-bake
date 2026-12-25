import { StyleSheet } from "@bake-native/react";
import { useGT } from "gt-react";

import { pageBar, pageToolbar, withClose } from "./page-bar";
import { PageWithBars } from "./PageBar";
import type { PageFrameProps } from "./PageFrame.types";

/** A page of a stack with the bars that its screen described in its options. */
export function PageFrame({ options, canGoBack, onBack, onClose, children }: PageFrameProps) {
  const gt = useGT();
  const bar = pageBar(options, canGoBack);
  return (
    <PageWithBars
      bar={bar && onClose ? withClose(bar, gt`Close`, onClose) : bar}
      toolbar={pageToolbar(options)}
      backgroundColor={StyleSheet.flatten(options.headerStyle)?.backgroundColor}
      onBack={onBack}
    >
      {children}
    </PageWithBars>
  );
}
