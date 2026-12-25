import { useEffect } from "react";

/** The browser asks before Back, a reload or a closed tab ends the app with unsaved input. */
export function useLeaveGuard(active: boolean): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the browser while input is unsaved
  useEffect(() => {
    if (!active) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [active]);
}
