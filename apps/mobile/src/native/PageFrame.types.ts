import type { ReactNode } from "react";

import type { NativeStackNavigationOptions } from "../platform/native-stack-types";

export interface PageFrameProps {
  readonly options: NativeStackNavigationOptions;
  readonly canGoBack: boolean;
  readonly onBack: () => void;
  /** Closes the sheet that the page starts, where it starts one. */
  readonly onClose?: (() => void) | null;
  readonly children: ReactNode;
}
