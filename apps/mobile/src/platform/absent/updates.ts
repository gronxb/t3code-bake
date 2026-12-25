// The app has no updates over the air: a new version is a new build.
import { absent } from "./errors";

export interface UpdatesLogEntry {
  readonly timestamp: number;
  readonly message: string;
  readonly code: string;
  readonly level: string;
  readonly stacktrace?: ReadonlyArray<string>;
}
export const isEnabled: boolean = false;
export const isEmbeddedLaunch = true;
export const channel: string | null = null;
export const updateId: string | null = null;
export const runtimeVersion: string | null = null;
export const createdAt: Date | null = null;
export const manifest: Readonly<Record<string, unknown>> | null = null;
export const checkForUpdateAsync = absent("Updates");
export const fetchUpdateAsync = absent("Updates");
export const reloadAsync: (options?: object) => Promise<void> = absent("Updates");
export const readLogEntriesAsync = async (_age?: number): Promise<Array<UpdatesLogEntry>> => [];
export const useUpdates = () => ({ isUpdatePending: false, isUpdateAvailable: false });
