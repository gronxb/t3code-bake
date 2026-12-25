import { AppInfo } from "../../native/app-info/AppInfo.native";

export const nativeBuildVersion: string | null = AppInfo.buildNumber;
export const nativeApplicationVersion: string | null = AppInfo.appVersion;
export const applicationId: string | null = AppInfo.bundleId;
