import { useNativeLayoutMetrics } from "./native-layout-metrics";
import { SYSTEM_BARS_SUPPORTED } from "./native-glass";

export function useNativeMailSearchToolbar() {
  const metrics = useNativeLayoutMetrics();
  return (
    SYSTEM_BARS_SUPPORTED &&
    (metrics === null ||
      metrics.horizontalSizeClass === "compact" ||
      metrics.verticalBarEdge === "none")
  );
}
