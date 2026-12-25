import { Platform as Host } from "@bake-native/react";

/**
 * Upstream has two looks, picked by `Platform.OS`: iOS and Android's Material. Windows, macOS and
 * the web have no look of their own upstream, so they take the Material one, as their files do
 * (scripts/bake-plugins.ts). `target` is the host the app really runs on.
 */
type Look = "ios" | "android";
const look: Look = process.env.EXPO_OS === "ios" || Host.OS === "ios" ? "ios" : "android";

export const target = Host.OS;
/** Runs in a window with a mouse and a keyboard. */
export const isDesktop = target !== "ios" && target !== "android";

export const Platform = {
  OS: look as Look | "web",
  /** The API level that the Material files ask for: the newest look, off Android as well. */
  Version: target === "android" ? Number(Host.Version) || 28 : target === "ios" ? Host.Version : 36,
  isPad: false,
  select<Value>(choices: {
    readonly ios?: Value;
    readonly android?: Value;
    readonly native?: Value;
    readonly web?: Value;
    readonly default?: Value;
  }): Value | undefined {
    return choices[look] ?? choices.native ?? choices.default;
  },
};
