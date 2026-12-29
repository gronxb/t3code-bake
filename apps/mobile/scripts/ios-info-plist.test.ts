import { expect, it } from "vite-plus/test";

import { iosInfoPlist } from "./ios-info-plist";

const links = {
  NSMotionUsageDescription: "Shake your device to show or hide the device preview controls.",
  NSPhotoLibraryAddUsageDescription: "Allow B3Code to save images and videos you choose to Photos.",
  CFBundleURLTypes: [
    { CFBundleURLName: "dev.bakenative.threaddesk", CFBundleURLSchemes: ["threaddesk"] },
  ],
};

it("lets only the debug app of `bake run` use plain http in the local network", () => {
  expect(iosInfoPlist(["node", "bake", "run", "ios"])).toEqual({
    ...links,
    NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
  });
});

it.each([
  ["bake", "run", "ios", "--release"],
  ["bake", "build", "--target", "ios"],
  ["bake", "package", "--target", "ios"],
])("includes the link scheme and add-only Photos explanation for %s %s %s %s", (...argv) => {
  expect(iosInfoPlist(argv)).toEqual(links);
});
