import { NO_SUBSCRIPTION } from "./errors";

export interface Action {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly icon?: string | null;
  readonly params?: Record<string, unknown> | null;
}
export const initial: Action | undefined = undefined as Action | undefined;
export const addListener = (_listener: (action: Action) => void) => NO_SUBSCRIPTION;
export const setItems = async (_items?: Array<Action>): Promise<void> => {};
