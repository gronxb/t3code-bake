import { expect, it } from "vite-plus/test";

import { systemVersion } from "./system-version";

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
