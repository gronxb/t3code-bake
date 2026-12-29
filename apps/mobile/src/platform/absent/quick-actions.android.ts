import { NativeModuleRegistry } from "@bake-native/core";
import type { LauncherShortcuts } from "../../../native/launcher-shortcuts/LauncherShortcuts.native";
import type { Action } from "./shortcut-action";
import { launcherActions } from "./shortcut-action";

export type { Action };
const native = NativeModuleRegistry.get<LauncherShortcuts>("LauncherShortcuts");

// Cold launches wait in the Activity until the first listener subscribes.
export const initial = undefined as Action | undefined;
export const { addListener, setItems } = launcherActions(native);
