// Stop listening with the unsubscribe function returned by onChange.
import { NativeModuleRegistry, type NativeModule, type Unsubscribe } from "@bake-native/core";

/** Active transport reported by the OS. */
export type NetworkType = "none" | "wifi" | "cellular" | "ethernet" | "other" | "unknown";

/** Snapshot of the device's network connectivity. */
export interface NetworkState {
  /** Whether the device has an active network interface. */
  isConnected: boolean;
  /**
   * Whether the active interface reports internet reachability.
   * Reflects OS-validated connectivity on Android (`NET_CAPABILITY_VALIDATED`); mirrors
   * `isConnected` on Apple, Windows, and Web.
   */
  isInternetReachable: boolean;
  /** Primary network transport type. */
  connectionType: NetworkType;
}

/**
 * Network connectivity state and change notifications.
 * @throws E_PERMISSION missing network state permission (Android requires `android.permission.ACCESS_NETWORK_STATE`)
 */
export interface Network extends NativeModule {
  /** Returns the current network connectivity snapshot. */
  getState(): Promise<NetworkState>;
  /** Emits whenever the active network state or transport changes. */
  onChange(listener: (state: NetworkState) => void): Unsubscribe;
}

export const Network = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Network>("Network");

declare module "@bake-native/core" {
  interface NativeModules {
    Network: Network;
  }
}
