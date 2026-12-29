type PlistValue =
  | string
  | boolean
  | readonly PlistValue[]
  | { readonly [name: string]: PlistValue };

/**
 * The app opens `threaddesk://` links in every build. Plain http and ws to a server in the same
 * network work only in the debug app of `bake run ios`: every other command makes an app that takes
 * https and nothing else.
 */
export function iosInfoPlist(argv: readonly string[]): Readonly<Record<string, PlistValue>> {
  const debug = argv.includes("run") && !argv.includes("--release");
  return {
    NSMotionUsageDescription: "Shake your device to show or hide the device preview controls.",
    NSPhotoLibraryAddUsageDescription:
      "Allow B3Code to save images and videos you choose to Photos.",
    CFBundleURLTypes: [
      { CFBundleURLName: "dev.bakenative.threaddesk", CFBundleURLSchemes: ["threaddesk"] },
    ],
    ...(debug ? { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } : {}),
  };
}
