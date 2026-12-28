import { appleSystemSpeechRate, isAppleWebKit } from "@t3tools/client-runtime/read-aloud";

/** A browser can preview either mobile layout without changing its speech engine. */
export function systemSpeechRate(speed: number, look: string, browserAgent?: string) {
  const apple = browserAgent === undefined ? look === "ios" : isAppleWebKit(browserAgent);
  return apple ? appleSystemSpeechRate(speed) : speed;
}
