import type { NativeScrollEvent, NativeSyntheticEvent } from "./react-native-gaps";

interface ScrollSource {
  readonly scrollLeft?: number;
  readonly scrollTop?: number;
  readonly scrollWidth?: number;
  readonly scrollHeight?: number;
  readonly clientWidth?: number;
  readonly clientHeight?: number;
}
/** The host's scroll event, which is the web's, in the form upstream's handlers read. */
export function scrollEventOf(event: unknown): NativeSyntheticEvent<NativeScrollEvent> {
  const source = ((event as { currentTarget?: ScrollSource } | null)?.currentTarget ??
    (event as { target?: ScrollSource } | null)?.target ??
    {}) as ScrollSource;
  return {
    nativeEvent: {
      contentOffset: { x: source.scrollLeft ?? 0, y: source.scrollTop ?? 0 },
      contentSize: { width: source.scrollWidth ?? 0, height: source.scrollHeight ?? 0 },
      layoutMeasurement: { width: source.clientWidth ?? 0, height: source.clientHeight ?? 0 },
    },
  };
}
