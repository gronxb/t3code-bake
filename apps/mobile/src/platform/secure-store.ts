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

let lastWrite: Promise<unknown> = Promise.resolve();

/**
 * Engine gap (#1170): two first writes at the same time can each make a key on Android, and one of
 * the values can never be read again. So a write starts after the one before it has ended.
 */
export function setItemAsync(
  key: string,
  value: string,
  options?: SecureStoreOptions,
): Promise<void> {
  const write = lastWrite.then(() => SecureStorage.setItem(key, value, hostOptions(options)));
  lastWrite = write.catch(() => undefined);
  return write;
}

export const deleteItemAsync = (key: string, options?: SecureStoreOptions) =>
  SecureStorage.deleteItem(key, hostOptions(options));
