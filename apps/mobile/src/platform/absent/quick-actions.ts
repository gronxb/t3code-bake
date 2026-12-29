import type { Action } from "./shortcut-action";
import { NO_SUBSCRIPTION } from "./errors";

export type { Action } from "./shortcut-action";
export const initial: Action | undefined = undefined as Action | undefined;
export const addListener = (_listener: (action: Action) => void) => NO_SUBSCRIPTION;
export const setItems = async (_items?: Array<Action>): Promise<void> => {};
