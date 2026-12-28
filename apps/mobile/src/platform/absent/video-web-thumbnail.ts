// Pure web video thumbnail geometry and off-DOM HTMLVideoElement + Canvas frame extraction.

export type VideoThumbnail = {
  readonly uri?: string;
  readonly width: number;
  readonly height: number;
};

export interface WebVideoElementLike {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  readonly error: { readonly code?: number; readonly message?: string } | null;
  muted: boolean;
  loop: boolean;
  volume: number;
  playbackRate: number;
  defaultPlaybackRate: number;
  preservesPitch?: boolean;
  playsInline: boolean;
  preload: string;
  play(): Promise<void> | undefined;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export interface WebCanvasContextLike {
  drawImage(image: unknown, dx: number, dy: number, dWidth: number, dHeight: number): void;
}

export interface WebCanvasLike {
  width: number;
  height: number;
  getContext(contextId: "2d"): WebCanvasContextLike | null;
  toDataURL(type?: string, quality?: number): string;
}

export interface WebVideoHost {
  createVideo(): WebVideoElementLike | null;
  createCanvas(): WebCanvasLike | null;
  resolveFileUri?(uri: string): Promise<{ readonly url: string; readonly revoke: () => void }>;
}

const HAVE_CURRENT_DATA = 2;

export function fitThumbnailSize(
  videoWidth: number,
  videoHeight: number,
  maxWidth?: number,
  maxHeight?: number,
): { readonly width: number; readonly height: number } | null {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth <= 0 ||
    videoHeight <= 0
  ) {
    return null;
  }
  const boundW =
    maxWidth !== undefined && Number.isFinite(maxWidth) && maxWidth > 0
      ? Math.min(videoWidth, maxWidth)
      : videoWidth;
  const boundH =
    maxHeight !== undefined && Number.isFinite(maxHeight) && maxHeight > 0
      ? Math.min(videoHeight, maxHeight)
      : videoHeight;
  const scale = Math.min(1, boundW / videoWidth, boundH / videoHeight);
  return {
    width: Math.max(1, Math.round(videoWidth * scale)),
    height: Math.max(1, Math.round(videoHeight * scale)),
  };
}

export function clampSeekTime(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return seconds;
  return Math.min(seconds, duration);
}

export async function extractWebVideoThumbnails(input: {
  readonly host: WebVideoHost;
  readonly url: string;
  readonly times: ReadonlyArray<number>;
  readonly options?: { readonly maxWidth?: number; readonly maxHeight?: number };
  readonly isStale: () => boolean;
  readonly registerAbort: (abort: () => void) => () => void;
}): Promise<Array<VideoThumbnail>> {
  const { host, url, times, options, isStale, registerAbort } = input;
  if (times.length === 0 || isStale()) return [];

  const extractor = host.createVideo();
  if (!extractor) return [];

  let cancelled = false;
  let rejectPending: ((reason: Error) => void) | null = null;
  const unregisterAbort = registerAbort(() => {
    cancelled = true;
    rejectPending?.(new Error("Thumbnail extraction cancelled."));
  });

  const waitForEvent = (
    readyCheck: (() => boolean) | null,
    successEvents: ReadonlyArray<string>,
    start?: () => void,
  ): Promise<void> => {
    if (cancelled || isStale()) {
      return Promise.reject(new Error("Thumbnail extraction cancelled."));
    }
    if (readyCheck?.()) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        rejectPending = null;
        for (const name of successEvents) extractor.removeEventListener(name, onSuccess);
        extractor.removeEventListener("error", onError);
      };
      const onSuccess = () => {
        if (readyCheck && !readyCheck()) return;
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("Video could not be decoded for thumbnail."));
      };
      rejectPending = (reason) => {
        cleanup();
        reject(reason);
      };
      for (const name of successEvents) extractor.addEventListener(name, onSuccess);
      extractor.addEventListener("error", onError);
      try {
        start?.();
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  };

  try {
    extractor.muted = true;
    extractor.playsInline = true;
    extractor.preload = "auto";
    extractor.src = url;
    try {
      extractor.load();
    } catch {}

    await waitForEvent(
      () => extractor.readyState >= HAVE_CURRENT_DATA && extractor.videoWidth > 0,
      ["loadeddata", "canplay", "loadedmetadata"],
    );

    const results: Array<VideoThumbnail> = [];
    for (const requestedTime of times) {
      if (cancelled || isStale()) return [];
      const duration = Number.isFinite(extractor.duration) ? extractor.duration : 0;
      const maxTime = duration > 0.05 ? duration - 0.05 : duration;
      const targetTime = clampSeekTime(requestedTime, maxTime);

      if (Math.abs(extractor.currentTime - targetTime) > 0.001) {
        await waitForEvent(null, ["seeked"], () => {
          extractor.currentTime = targetTime;
        });
      }
      if (cancelled || isStale()) return [];

      const size = fitThumbnailSize(
        extractor.videoWidth,
        extractor.videoHeight,
        options?.maxWidth,
        options?.maxHeight,
      );
      if (!size) continue;

      let uri: string | undefined;
      const canvas = host.createCanvas();
      if (canvas) {
        canvas.width = size.width;
        canvas.height = size.height;
        try {
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(extractor, 0, 0, size.width, size.height);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
            if (dataUrl.startsWith("data:image/")) {
              uri = dataUrl;
            }
          }
        } catch {
          // Cross-origin video without CORS taints canvas; keep real frame dimensions without URI.
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
      results.push(uri ? { uri, ...size } : size);
    }
    return results;
  } finally {
    unregisterAbort();
    rejectPending = null;
    try {
      extractor.pause();
      extractor.removeAttribute("src");
      extractor.load();
    } catch {}
  }
}
