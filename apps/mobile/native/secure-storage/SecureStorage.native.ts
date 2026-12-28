// Read after mount. Synchronous reads never wait for the main thread.
// For existing Expo entries use format "expo-secure-store" and the original keychainService as service.
// Entries requiring authentication return null. Browsers have no secure store.
import { NativeModuleRegistry, type NativeModule } from "@bake-native/core";

/** When the value can be read (Apple; the Keychain's kSecAttrAccessible). Default `whenUnlocked`. */
export type SecureStorageAccessible =
  | "whenUnlocked"
  | "whenUnlockedThisDeviceOnly"
  | "afterFirstUnlock"
  | "afterFirstUnlockThisDeviceOnly"
  | "whenPasscodeSetThisDeviceOnly";

/** The storage layout: the module's own (default), or expo-secure-store's (iOS and Android). */
export type SecureStorageFormat = "bake" | "expo-secure-store";

export interface SecureStorageOptions {
  /** Defaults to bakenative.secure-storage, suffixed with the app id on macOS and Windows.
   * Expo format defaults to app on iOS and key_v1 on Android. */
  service?: string;
  /** Apple only: when the value can be read. Applied when the value is written. */
  accessible?: SecureStorageAccessible;
  /** Apple only: a Keychain access group shared with the app's extensions (needs the entitlement). */
  accessGroup?: string;
  /** The layout to read and write. Windows has one layout and ignores it. */
  format?: SecureStorageFormat;
}

/**
 * Strings in the platform's secure store. It is for small secrets: larger data belongs in a file.
 * @throws E_ARGUMENT an empty key
 * @throws E_UNAVAILABLE the host has no secure store (the web)
 * @throws E_FAILED the store refused the operation (the message has its status)
 */
export interface SecureStorage extends NativeModule {
  /** The value stored under `key`, or null. */
  getItem(key: string, options?: SecureStorageOptions): Promise<string | null>;
  /** The same, synchronously, on the JS thread: for a read right after the first commit. */
  getItemSync(key: string, options?: SecureStorageOptions): string | null;
  /** Stores `value` under `key`, replacing an earlier value. */
  setItem(key: string, value: string, options?: SecureStorageOptions): Promise<void>;
  /** Removes `key`. Removing a key that is not there is not an error. */
  deleteItem(key: string, options?: SecureStorageOptions): Promise<void>;
}

export const SecureStorage =
  /* @__PURE__ */ NativeModuleRegistry.getEnforcing<SecureStorage>("SecureStorage");

declare module "@bake-native/core" {
  interface NativeModules {
    SecureStorage: SecureStorage;
  }
}
