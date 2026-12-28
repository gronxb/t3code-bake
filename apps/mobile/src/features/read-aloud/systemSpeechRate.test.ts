import { expect, it } from "vite-plus/test";
import { systemSpeechRate } from "./systemSpeechRate";

it("uses the speech engine's rate curve independently of the preview layout", () => {
  const safari = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15";
  const chrome = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";
  for (const look of ["android", "ios"]) {
    expect(systemSpeechRate(2.5, look, safari)).toBe(1.5);
    expect(systemSpeechRate(2.5, look, chrome)).toBe(2.5);
    expect(systemSpeechRate(0.75, look, safari)).toBe(0.75);
  }
  expect(systemSpeechRate(2.5, "ios")).toBe(1.5);
  expect(systemSpeechRate(2.5, "android")).toBe(2.5);
});
