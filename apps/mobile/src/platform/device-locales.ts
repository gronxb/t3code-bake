/** The languages the user chose for the device, the first one first. */
export function getDeviceLocales(): string[] {
  const listed = globalThis.navigator?.languages;
  return listed?.length ? [...listed] : [Intl.DateTimeFormat().resolvedOptions().locale];
}
