// Constants are captured at module installation. Read them after mount to avoid stale cached frames.
import { NativeModuleRegistry, type NativeModule } from "@bake-native/core";

/** The running app and the device it runs on. Constants; null where the platform has no value. */
export interface AppInfo extends NativeModule {
  /**
   * The user-visible version: CFBundleShortVersionString (Apple), versionName (Android), the
   * executable's ProductVersion (Windows). Null on the web.
   */
  readonly appVersion: string | null;
  /**
   * The build number: CFBundleVersion (Apple), versionCode (Android), the last part of the
   * executable's file version (Windows). Null on the web.
   */
  readonly buildNumber: string | null;
  /**
   * The app's id: the bundle identifier (Apple), the applicationId (Android), the package family
   * name of a packaged app or else the executable's name (Windows). The page's origin on the web.
   */
  readonly bundleId: string | null;
  /**
   * The hardware model: `iPhone17,1` / `Mac15,3` (Apple, the simulator's simulated model),
   * Build.MODEL (Android), the BIOS SystemProductName (Windows). Null on the web.
   */
  readonly deviceModel: string | null;
  /** Device maker reported by the OS, or null when unavailable. */
  readonly manufacturer: string | null;
  /**
   * The device's name. iOS 16 and later return the generic name (`iPhone`, `iPad`), as UIKit does
   * without Apple's user-assigned-device-name entitlement. The computer name on macOS and Windows,
   * Settings.Global.DEVICE_NAME on Android. Null on the web.
   */
  readonly deviceName: string | null;
  /** `iOS`, `iPadOS`, `macOS`, `Android`, `Windows`, or the browser's platform on the web. */
  readonly osName: string;
  /** The OS version: `18.2`, `15.1.1`, `15` (Android release), `10.0.26100`. Empty when unknown. */
  readonly osVersion: string;
  /** Android SDK level, including minor releases such as Android 12L. Null elsewhere. */
  readonly androidApiLevel: number | null;
}

export const AppInfo = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<AppInfo>("AppInfo");

declare module "@bake-native/core" {
  interface NativeModules {
    AppInfo: AppInfo;
  }
}
