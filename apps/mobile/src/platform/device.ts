import { Platform } from "@bake-native/react";

import { AppInfo } from "../../native/app-info/AppInfo.native";

export const DeviceType = { UNKNOWN: 0, PHONE: 1, TABLET: 2, DESKTOP: 3 } as const;

const platform: string = Platform.OS;

export const osVersion: string | null = AppInfo.osVersion || null;
export const modelName: string | null = AppInfo.deviceModel;

/** Engine gap: the host does not tell a phone from a tablet on Android. */
export const deviceType: number =
  AppInfo.osName === "iPadOS"
    ? DeviceType.TABLET
    : platform === "ios"
      ? DeviceType.PHONE
      : platform === "android"
        ? DeviceType.UNKNOWN
        : DeviceType.DESKTOP;

/** Engine gap: AppInfo has the model, not its maker. */
export const manufacturer: string | null = null;
