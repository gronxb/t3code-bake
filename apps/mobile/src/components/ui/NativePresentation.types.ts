import type { ReactElement } from "react";

import type { ViewProps } from "../../platform/views";

export interface PresentationSourceProps extends ViewProps {
  readonly children: ReactElement;
  readonly identifier: string;
}
