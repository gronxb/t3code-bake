export interface LoadedImageSize {
  readonly width: number;
  readonly height: number;
}

const positive = (value: unknown): value is number => typeof value === "number" && value > 0;

/** The picture's own size from its load event, as on an `img`. */
export function loadedImageSize(event: unknown): LoadedImageSize | null {
  if (typeof event !== "object" || event === null || !("target" in event)) return null;
  const { target } = event;
  if (typeof target !== "object" || target === null) return null;
  if (!("naturalWidth" in target && "naturalHeight" in target)) return null;
  const { naturalWidth: width, naturalHeight: height } = target;
  return positive(width) && positive(height) ? { width, height } : null;
}
