// BakeNative runs the app's code on one thread.
export function scheduleOnUI<Args extends Array<any>>(
  call: (...args: Args) => unknown,
  ...args: Args
): void {
  void call(...args);
}
