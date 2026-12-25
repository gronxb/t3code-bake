import type { ReactNode } from "react";

import type { NativeStackNavigationOptions } from "../platform/native-stack-types";

export interface PageFrameProps {
  readonly options: NativeStackNavigationOptions;
  readonly canGoBack: boolean;
  readonly onBack: () => void;
  readonly children: ReactNode;
}
