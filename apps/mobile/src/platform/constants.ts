import { AppInfo } from "../../native/app-info/AppInfo.native";
import { randomUUID } from "./crypto";

// Not upstream's schemes: this unofficial app must not open the links of an installed T3 Code.
export const APP_SCHEME = "threaddesk";
const APP_ID = "dev.bakenative.threaddesk";

interface AppConfig {
  readonly version?: string;
  readonly scheme?: string | ReadonlyArray<string>;
  readonly ios?: { readonly bundleIdentifier?: string };
  readonly android?: { readonly package?: string };
  readonly extra?: Readonly<Record<string, any>>;
}

const expoConfig: AppConfig = {
  get version() {
    return AppInfo.appVersion ?? undefined;
  },
  scheme: APP_SCHEME,
  ios: { bundleIdentifier: APP_ID },
  android: { package: APP_ID },
  // No relay, sign-in or trace address: this build talks only to the servers a person adds.
  extra: { appVariant: "development", iosPersonalTeamBuild: false },
};

export default {
  expoConfig: expoConfig as AppConfig | null,
  sessionId: randomUUID(),
  get deviceName(): string | undefined {
    return AppInfo.deviceName ?? undefined;
  },
};
