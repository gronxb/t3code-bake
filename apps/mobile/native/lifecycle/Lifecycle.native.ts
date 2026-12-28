// Read lifecycle state after mounting. The build-time render has no live app state.
import { NativeModuleRegistry, type NativeModule, type Unsubscribe } from "@bake-native/core";

/** High-level foreground/background state of the host application. */
export type AppLifecycleState = "active" | "inactive" | "background";

/** App lifecycle state reader and change stream. */
export interface Lifecycle extends NativeModule {
  /**
   * Returns the current app lifecycle state synchronously.
   * Call in an effect or event handler, never during initial render.
   */
  getState(): AppLifecycleState;
  /** Subscribes to app lifecycle state changes; call the returned function to unsubscribe. */
  onStateChange(listener: (state: AppLifecycleState) => void): Unsubscribe;
}

export const Lifecycle = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Lifecycle>("Lifecycle");

declare module "@bake-native/core" {
  interface NativeModules {
    Lifecycle: Lifecycle;
  }
}
