// Haptics: impact, notification and selection feedback.
//
//   import { Haptics } from '../native/haptics/Haptics.native';
//   Haptics.impact('light');
//
// The spec for Haptics.ios.swift (Taptic Engine), Haptics.mac.swift (Force Touch trackpad),
// Haptics.kt (the view's haptic feedback) and Haptics.web.ts (navigator.vibrate). Each call is a
// no-op on hardware without haptics and on targets without an implementation (such as Windows),
// because the binding opts into `unsupported: 'noop'`.
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

export type ImpactStyle = 'light' | 'medium' | 'heavy' | 'soft' | 'rigid';

export type NotificationType = 'success' | 'warning' | 'error';

/** Haptic feedback (a no-op on hardware without it). */
export interface Haptics extends NativeModule {
  /** An impact (default `medium`). */
  impact(style?: ImpactStyle): void;
  /** A notification pattern (default `success`). */
  notification(type?: NotificationType): void;
  /** A selection change tick. */
  selection(): void;
}

export const Haptics = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Haptics>('Haptics', {
  unsupported: 'noop',
});

declare module '@bake-native/core' {
  interface NativeModules {
    Haptics: Haptics;
  }
}
