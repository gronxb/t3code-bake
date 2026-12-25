import { Image as HostImage, type ImageProps as HostImageProps } from "@bake-native/react";

export interface ImageSource {
  readonly uri: string;
  readonly cacheKey?: string;
  readonly width?: number;
  readonly height?: number;
}

export interface ImageProps extends Omit<HostImageProps, "source" | "resizeMode"> {
  readonly source?: ImageSource | string | null;
  readonly contentFit?: "cover" | "contain" | "fill" | "none";
  /** Hints for upstream's image library. The host has its own cache and reuses views itself. */
  readonly cachePolicy?: "none" | "disk" | "memory" | "memory-disk" | null;
  readonly recyclingKey?: string | null;
}

const RESIZE_MODE = {
  cover: "cover",
  contain: "contain",
  fill: "stretch",
  none: "center",
} as const;

export function Image({
  source,
  contentFit = "cover",
  cachePolicy: _cachePolicy,
  recyclingKey: _recyclingKey,
  ...props
}: ImageProps) {
  const uri = typeof source === "string" ? source : source?.uri;
  return (
    <HostImage {...props} source={uri ? { uri } : null} resizeMode={RESIZE_MODE[contentFit]} />
  );
}
