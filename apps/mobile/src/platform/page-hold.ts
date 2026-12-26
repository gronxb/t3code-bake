import type { StackScreenOptions } from "./native-stack-screens";

/** Whether the host may take a page away by itself: `asks` once it holds input that is not saved. */
export type PageHold = "free" | "asks" | "stays";

export function pageHold(options: StackScreenOptions, prevented: boolean, ios: boolean): PageHold {
  if (prevented) return "asks";
  if (options.gestureEnabled !== false) return "free";
  // Upstream's Android back closes a full-screen page without a gesture, such as a video.
  return ios || options.presentation === "formSheet" ? "stays" : "free";
}
