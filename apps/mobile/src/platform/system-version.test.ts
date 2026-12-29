import { NativeModuleRegistry, registerWebModule } from "@bake-native/core";
import type { AppInfo } from "../../native/app-info/AppInfo.native";
import { expect, it } from "vite-plus/test";

import { deriveDeviceType } from "../lib/device-type";
import { isPadHost, systemVersion } from "./system-version";

it.each([
  ["9", 28],
  ["10", 29],
  ["11", 30],
  ["12", 31],
  ["13", 33],
  ["15", 35],
  ["16", 36],
  ["", 28],
])("gives the API level of Android %s", (release, level) => {
  expect(systemVersion("android", release)).toBe(level);
});

it("keeps the version of iOS", () => {
  expect(systemVersion("ios", "26.4.1")).toBe("26.4.1");
});

it("distinguishes a narrow iPad window from an iPhone of the same width", () => {
  const metrics = {
    width: 390,
    height: 844,
    horizontalSizeClass: "compact",
    verticalBarEdge: "none",
    safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
    reservedRegions: [],
  } as const;
  const device = (osName: string) =>
    deriveDeviceType({ isPad: isPadHost("ios", { osName }), metrics });
  expect(device("iPadOS")).toBe("pad");
  expect(device("iOS")).toBe("phone");
});

it("does not read Apple device information on other hosts", () => {
  for (const target of ["android", "web", "windows", "macos"]) {
    expect(
      isPadHost(target, {
        get osName(): string {
          throw new Error("unexpected device read");
        },
      }),
    ).toBe(false);
  }
});

it("uses the Android SDK when releases share a version or have no numeric name", () => {
  expect(systemVersion("android", "12", { androidApiLevel: 31 })).toBe(31);
  expect(systemVersion("android", "12", { androidApiLevel: 32 })).toBe(32);
  expect(systemVersion("android", "preview", { androidApiLevel: 36 })).toBe(36);
  expect(systemVersion("ios", "18.2", { androidApiLevel: null })).toBe("18.2");
});

it("checks for the SDK before reading an older host's constants", () => {
  registerWebModule("ReleaseOnlyAppInfo", { osVersion: "15" });
  const oldHost = NativeModuleRegistry.getEnforcing<AppInfo>("ReleaseOnlyAppInfo");
  expect(() => oldHost.androidApiLevel).toThrow(/androidApiLevel/);
  expect(systemVersion("android", oldHost.osVersion, oldHost)).toBe(35);
});
