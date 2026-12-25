import {
  Image as HostImage,
  View as HostView,
  type ImageProps as HostImageProps,
  type StyleProp,
  type ViewStyle,
} from "@bake-native/react";

import { absent, NotInThisVersionError } from "./absent/errors";

export interface ImageSource {
  readonly uri?: string;
  readonly cacheKey?: string;
  readonly width?: number;
  readonly height?: number;
  readonly headers?: Readonly<Record<string, string>>;
}
/** A picture that is loaded already. */
export interface ImageRef extends ImageSource {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  release(): void;
}
type Source = ImageSource | string | number | null;
export interface ImageLoadEventData {
  readonly source: { readonly width: number; readonly height: number; readonly url: string };
}

export interface ImageProps extends Omit<
  HostImageProps,
  "source" | "resizeMode" | "style" | "onLoad" | "onError"
> {
  readonly source?: Source;
  readonly style?: StyleProp<ViewStyle>;
  readonly contentFit?: "cover" | "contain" | "fill" | "none" | "scale-down";
  readonly resizeMode?: "cover" | "contain" | "stretch" | "center";
  readonly placeholder?: Source;
  // Engine gap (#1170): on Android the event does not tell the picture's size.
  readonly onLoad?: (event: unknown) => void;
  readonly onError?: (event: unknown) => void;
  readonly onLoadStart?: () => void;
  readonly onLoadEnd?: () => void;
  readonly pointerEvents?: "auto" | "none";
  /** Hints for upstream's image library. The host has its own cache and reuses views itself. */
  readonly cachePolicy?: "none" | "disk" | "memory" | "memory-disk" | null;
  readonly recyclingKey?: string | null;
  readonly allowDownscaling?: boolean;
  readonly accessibilityIgnoresInvertColors?: boolean;
  readonly placeholderContentFit?: string;
  readonly contentPosition?: string;
  readonly transition?: unknown;
  readonly priority?: string;
  readonly autoplay?: boolean;
  readonly blurRadius?: number;
  // Engine gap: a picture cannot be drawn in one color.
  readonly tintColor?: string;
}

const RESIZE_MODE = {
  cover: "cover",
  contain: "contain",
  "scale-down": "contain",
  fill: "stretch",
  none: "center",
} as const;

const uriOf = (source: Source | undefined): string | undefined =>
  typeof source === "string" ? source : typeof source === "object" ? source?.uri : undefined;

function ImageView({
  source,
  contentFit = "cover",
  resizeMode,
  placeholder,
  pointerEvents,
  style,
  onLoad,
  onError,
  onLoadStart: _1,
  onLoadEnd,
  cachePolicy: _2,
  recyclingKey: _3,
  allowDownscaling: _4,
  accessibilityIgnoresInvertColors: _5,
  placeholderContentFit: _6,
  contentPosition: _7,
  transition: _8,
  priority: _9,
  autoplay: _10,
  blurRadius: _11,
  tintColor: _12,
  ...props
}: ImageProps) {
  const uri = uriOf(source) ?? uriOf(placeholder);
  const shape = [style, pointerEvents ? { pointerEvents } : undefined];
  // Without a source upstream draws an empty view of the same size.
  if (!uri) return <HostView className={props.className} style={shape} />;
  return (
    <HostImage
      {...props}
      style={shape}
      source={{ uri }}
      resizeMode={resizeMode ?? RESIZE_MODE[contentFit]}
      onLoad={
        onLoad || onLoadEnd
          ? (event) => {
              onLoad?.(event);
              onLoadEnd?.();
            }
          : undefined
      }
      onError={
        onError || onLoadEnd
          ? (event) => {
              onError?.(event);
              onLoadEnd?.();
            }
          : undefined
      }
    />
  );
}

export const Image = Object.assign(ImageView, {
  /**
   * Upstream decodes a picture before it is shown. BakeNative decodes when it draws, and does not
   * tell a picture's size, so this hands the source back.
   */
  async loadAsync(
    source: Source,
    options?: { readonly maxWidth?: number; readonly maxHeight?: number },
  ): Promise<ImageRef> {
    // Engine gap (#1170): no module makes a picture smaller, and the whole one is no answer.
    if (options?.maxWidth !== undefined || options?.maxHeight !== undefined)
      throw new NotInThisVersionError("Making a picture smaller");
    const uri = uriOf(source);
    if (!uri) throw new Error("The picture has no address");
    const known = typeof source === "object" ? source : null;
    return { width: 0, height: 0, ...known, uri, release() {} };
  },
  resolveAssetSource(source: Source): { readonly uri: string } | null {
    const uri = uriOf(source);
    return uri ? { uri } : null;
  },
  // Engine gap (#1170): the host's picture cache cannot be written or read by a key.
  writeToCacheAsync: absent("Storing a picture"),
  getCachePathAsync: async (_cacheKey: string): Promise<string | null> => null,
  async prefetch(_urls: string | string[], _options?: unknown): Promise<boolean> {
    return false;
  },
});
