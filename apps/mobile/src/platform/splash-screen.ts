// The first screen is baked into the app, so no splash screen covers it.
export async function preventAutoHideAsync(): Promise<boolean> {
  return false;
}
export function setOptions(_options: { fade?: boolean; duration?: number }): void {}
export function hide(): void {}
