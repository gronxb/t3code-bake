/**
 * The number that `Platform.Version` has upstream, from the version that `AppInfo` reads: "26.4.1"
 * on iOS, the API level on Android, whose `AppInfo` gives the release ("9", "15").
 */
export function systemVersion(
  system: "ios" | "android",
  version: string,
  info?: { readonly androidApiLevel?: number | null },
): string | number {
  if (system === "ios") return version;
  const sdk = info && "androidApiLevel" in info ? info.androidApiLevel : null;
  if (typeof sdk === "number" && sdk > 0) return sdk;
  // Hosts built before AppInfo exposed SDK_INT only supply the release.
  const release = Number.parseInt(version, 10);
  // Android 12 is API 31 and 12L is 32, both with the release "12".
  if (release >= 13) return release + 20;
  return release === 12 ? 31 : release === 11 ? 30 : release === 10 ? 29 : 28;
}

export function isPadHost(target: string, info: { readonly osName: string }): boolean {
  return target === "ios" && info.osName === "iPadOS";
}
