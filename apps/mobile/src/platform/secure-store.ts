import {
  SecureStorage,
  type SecureStorageAccessible,
} from "../../native/secure-storage/SecureStorage.native";

export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = "whenUnlockedThisDeviceOnly";
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = "afterFirstUnlockThisDeviceOnly";

export interface SecureStoreOptions {
  keychainAccessible?: SecureStorageAccessible;
}

const hostOptions = (options: SecureStoreOptions = {}) =>
  options.keychainAccessible ? { accessible: options.keychainAccessible } : undefined;

export const getItemAsync = (key: string, options?: SecureStoreOptions) =>
  SecureStorage.getItem(key, hostOptions(options));

export const getItem = (key: string, options?: SecureStoreOptions) =>
  SecureStorage.getItemSync(key, hostOptions(options));

export const setItemAsync = (key: string, value: string, options?: SecureStoreOptions) =>
  SecureStorage.setItem(key, value, hostOptions(options));

export const deleteItemAsync = (key: string, options?: SecureStoreOptions) =>
  SecureStorage.deleteItem(key, hostOptions(options));

// Engine gap: SecureStorage has no synchronous write. `setItem` stays missing here, so its two
// callers (useStartSideChat, voiceGrantStorage) do not compile instead of losing a failed write.
