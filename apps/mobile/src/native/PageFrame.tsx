import { StyleSheet } from "@bake-native/react";

import { pageBar, pageToolbar } from "./page-bar";
import { PageWithBars } from "./PageBar";
import type { PageFrameProps } from "./PageFrame.types";

/** A page of a stack with the bars that its screen described in its options. */
export function PageFrame({ options, canGoBack, onBack, children }: PageFrameProps) {
  return (
    <PageWithBars
      bar={pageBar(options, canGoBack)}
      toolbar={pageToolbar(options)}
      backgroundColor={StyleSheet.flatten(options.headerStyle)?.backgroundColor}
      onBack={onBack}
    >
      {children}
    </PageWithBars>
  );
}
