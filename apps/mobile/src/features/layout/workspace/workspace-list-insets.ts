import { useSafeAreaInsets } from "../../../platform/safe-area";

import { SYSTEM_BARS_SUPPORTED } from "../../../native/native-glass";

/** How far an empty workspace list keeps its message below a glass bar and its search. */
export function useWorkspaceListEmptyTopInset(): number {
  const insets = useSafeAreaInsets();
  return SYSTEM_BARS_SUPPORTED ? insets.top + 72 : 0;
}
