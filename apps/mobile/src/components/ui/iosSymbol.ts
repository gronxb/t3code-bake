import type { AppSymbolName } from "./AppSymbol";

/** Any symbol of iOS by its name, for the parts that only the iOS look draws. */
export const iosSymbol = (name: string): AppSymbolName => ({ ios: name, android: "check" });
