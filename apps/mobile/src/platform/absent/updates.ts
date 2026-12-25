// The app has no updates over the air: a new version is a new build.
import { absent } from "./errors";

export const isEnabled: boolean = false;
export const isEmbeddedLaunch = true;
export const channel: string | null = null;
export const updateId: string | null = null;
export const runtimeVersion: string | null = null;
export const createdAt: Date | null = null;
export const manifest: any = null;
export const checkForUpdateAsync: () => Promise<any> = absent("Updates");
export const fetchUpdateAsync: () => Promise<any> = absent("Updates");
export const reloadAsync: (options?: object) => Promise<void> = absent("Updates");
export const readLogEntriesAsync = async (_age?: number): Promise<Array<any>> => [];
export const useUpdates = () => ({ isUpdatePending: false, isUpdateAvailable: false });
