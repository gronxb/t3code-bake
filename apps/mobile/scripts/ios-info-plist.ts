/**
 * Plain http and ws to a server in the same network, in the debug app of `bake run ios` only. Every
 * other command makes an app that takes https and nothing else.
 */
export function iosInfoPlist(
  argv: readonly string[],
): Readonly<Record<string, { readonly [name: string]: boolean }>> {
  const debug = argv.includes("run") && !argv.includes("--release");
  return debug ? { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } : {};
}
