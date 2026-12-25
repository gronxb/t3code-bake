import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { StackScreenOptions } from "./native-stack-screens";

/** Whether the host may take a page away by itself: `asks` once it holds input that is not saved. */
export type PageHold = "free" | "asks" | "stays";

export function pageHold(options: StackScreenOptions, prevented: boolean): PageHold {
  if (prevented) return "asks";
  return options.gestureEnabled === false ? "stays" : "free";
}

/** Upstream's Android back closes a full-screen page without a gesture, such as a video. */
export function holdsBackKey(hold: PageHold, options: StackScreenOptions): boolean {
  return hold === "asks" || (hold === "stays" && options.presentation === "formSheet");
}

const returning = new Set<string>();
const kept = new Map<string, unknown>();

/** The host removed this page although it was held; its next visit takes over what it kept. */
export function expectReturn(routeKey: string): void {
  returning.add(routeKey);
}

export function forgetPage(routeKey: string): void {
  returning.delete(routeKey);
  kept.delete(routeKey);
}

/** State that outlives a visit which the host ended although the page was held. */
export function useHeldState<Value>(
  routeKey: string,
  initial: Value,
): [Value, Dispatch<SetStateAction<Value>>] {
  const [value, setValue] = useState(() =>
    kept.has(routeKey) ? (kept.get(routeKey) as Value) : initial,
  );
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the state to the page's next visit
  useEffect(() => {
    forgetPage(routeKey);
    return () => {
      if (returning.has(routeKey)) kept.set(routeKey, latest.current);
    };
  }, [routeKey]);
  return [value, setValue];
}
