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
