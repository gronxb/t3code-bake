import { expect, it } from "vite-plus/test";

import { iosInfoPlist } from "./ios-info-plist";

it("lets only the debug app of `bake run` use plain http in the local network", () => {
  expect(iosInfoPlist(["node", "bake", "run", "ios"])).toEqual({
    NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
  });
});

it.each([
  ["bake", "run", "ios", "--release"],
  ["bake", "build", "--target", "ios"],
  ["bake", "package", "--target", "ios"],
])("adds nothing for %s %s %s %s", (...argv) => {
  expect(iosInfoPlist(argv)).toEqual({});
});
