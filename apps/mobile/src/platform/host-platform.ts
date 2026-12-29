import { Platform as Host } from "@bake-native/react";

import { AppInfo } from "../../native/app-info/AppInfo.native";
import { isPadHost, systemVersion } from "./system-version";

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
  /**
   * The Material files ask for an API level: off the phones it is that of the newest look.
   * `Platform.Version` of the engine is always 1.
   * A getter, because the build draws the first screen where there is no device to ask.
   */
  get Version(): string | number {
    if (target === "android") return systemVersion(target, AppInfo.osVersion, AppInfo);
    return target === "ios" ? AppInfo.osVersion : 36;
  },
  get isPad(): boolean {
    return isPadHost(target, AppInfo);
  },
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
