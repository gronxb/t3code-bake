// Calls have no effect on hardware without haptic feedback.
import { NativeModuleRegistry, type NativeModule } from "@bake-native/core";

export type ImpactStyle = "light" | "medium" | "heavy" | "soft" | "rigid";

export type NotificationType = "success" | "warning" | "error";

/** Haptic feedback (a no-op on hardware without it). */
export interface Haptics extends NativeModule {
  /** An impact (default `medium`). */
  impact(style?: ImpactStyle): void;
  /** A notification pattern (default `success`). */
  notification(type?: NotificationType): void;
  /** A selection change tick. */
  selection(): void;
}

export const Haptics = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Haptics>("Haptics", {
  unsupported: "noop",
});

declare module "@bake-native/core" {
  interface NativeModules {
    Haptics: Haptics;
  }
}
