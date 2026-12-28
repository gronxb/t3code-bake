// Release orientation listeners with the unsubscribe function returned by onOrientationChange.
import { NativeModuleRegistry, type NativeModule, type Unsubscribe } from "@bake-native/core";

/** Current interface orientation of the screen. */
export type ScreenOrientation =
  | "portrait"
  | "portraitUpsideDown"
  | "landscapeLeft"
  | "landscapeRight"
  | "unknown";

/** Requested screen orientation lock policy. */
export type OrientationLock =
  | "default"
  | "all"
  | "portrait"
  | "landscape"
  | "landscapeLeft"
  | "landscapeRight";

/**
 * Display and screen utilities: keep-awake, brightness, orientation lock, and capture prevention.
 * @throws E_ARGUMENT invalid brightness value (must be finite and in `[0, 1]`)
 * @throws E_UNAVAILABLE the requested capability is not supported on this host
 * @throws E_FAILED the platform screen operation failed
 */
export interface ScreenUtils extends NativeModule {
  /** Prevents or allows the display from sleeping automatically. */
  setKeepAwake(enabled: boolean): Promise<void>;
  /** Returns current display brightness in [0, 1]. */
  getBrightness(): Promise<number>;
  /**
   * Sets display brightness in `[0, 1]` (throws `E_ARGUMENT` if non-finite or outside `[0, 1]`).
   * Applies system-wide on iOS and per-window on Android.
   */
  setBrightness(value: number): Promise<void>;
  /** Returns the current screen orientation. */
  getOrientation(): Promise<ScreenOrientation>;
  /** Locks the screen to the given orientation policy. */
  lockOrientation(lock: OrientationLock): Promise<void>;
  /** Releases any active orientation lock and restores default rotation. */
  unlockOrientation(): Promise<void>;
  /** Prevents or allows screenshots and screen recording of the app window. */
  preventScreenCapture(enabled: boolean): Promise<void>;
  /** Emits whenever the screen orientation changes. */
  onOrientationChange(listener: (orientation: ScreenOrientation) => void): Unsubscribe;
}

export const ScreenUtils =
  /* @__PURE__ */ NativeModuleRegistry.getEnforcing<ScreenUtils>("ScreenUtils");

declare module "@bake-native/core" {
  interface NativeModules {
    ScreenUtils: ScreenUtils;
  }
}
