import {
  clampSeekTime,
  extractWebVideoThumbnails,
  fitThumbnailSize,
  type VideoThumbnail,
  type WebCanvasContextLike,
  type WebCanvasLike,
  type WebVideoElementLike,
  type WebVideoHost,
} from "./video-web-thumbnail";

export { clampSeekTime, fitThumbnailSize };
export type {
  VideoThumbnail,
  WebCanvasContextLike,
  WebCanvasLike,
  WebVideoElementLike,
  WebVideoHost,
};

export type VideoPlayerStatus = "idle" | "loading" | "readyToPlay" | "error";

export type VideoSource =
  | string
  | {
      readonly uri: string;
      readonly contentType?: "auto" | "progressive" | "hls" | "dash";
    }
  | null;

export interface VideoPlayerEvents {
  readonly playingChange: { readonly isPlaying: boolean };
  readonly playbackRequestedChange: { readonly isPlaybackRequested: boolean };
  readonly statusChange: { readonly status: VideoPlayerStatus };
  readonly sourceChange: { readonly source: VideoSource };
  readonly playToEnd: void;
}

export interface VideoSubscription {
  remove(): void;
}

const TRACKED_VIDEO_EVENTS = [
  "loadstart",
  "durationchange",
  "loadedmetadata",
  "loadeddata",
  "canplay",
  "canplaythrough",
  "play",
  "playing",
  "pause",
  "waiting",
  "ended",
  "error",
] as const;

const HAVE_METADATA = 1;

export function sourceUriOf(source: VideoSource): string | null {
  if (source === null) return null;
  const raw = typeof source === "string" ? source : source.uri;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isNonFatalPlayRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) return false;
  const name = (error as { readonly name?: unknown }).name;
  return name === "AbortError" || name === "NotAllowedError";
}

function defaultBrowserVideoHost(): WebVideoHost {
  return {
    createVideo() {
      if (typeof document === "undefined" || typeof document.createElement !== "function") {
        return null;
      }
      const element = document.createElement("video");
      element.playsInline = true;
      element.preload = "metadata";
      return element;
    },
    createCanvas() {
      if (typeof document === "undefined" || typeof document.createElement !== "function") {
        return null;
      }
      return document.createElement("canvas");
    },
    async resolveFileUri(uri: string) {
      if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
        throw new Error("Local file playback is unavailable in this browser.");
      }
      const { readPhotoBlob } = await import("../../../native/file-system/FileSystem.web");
      const blob = readPhotoBlob(uri);
      const url = URL.createObjectURL(blob);
      let revoked = false;
      return {
        url,
        revoke: () => {
          if (revoked) return;
          revoked = true;
          URL.revokeObjectURL(url);
        },
      };
    },
  };
}

type ListenerMap = {
  [K in keyof VideoPlayerEvents]: Set<(event: VideoPlayerEvents[K]) => void>;
};

export class WebVideoPlayer {
  private readonly host: WebVideoHost;
  private readonly listeners: ListenerMap = {
    playingChange: new Set(),
    playbackRequestedChange: new Set(),
    statusChange: new Set(),
    sourceChange: new Set(),
    playToEnd: new Set(),
  };

  private element: WebVideoElementLike | null = null;
  private detachElementListeners: (() => void) | null = null;

  private resolvedUrl: string | null = null;
  private revokeResolvedUrl: (() => void) | null = null;

  private _status: VideoPlayerStatus = "idle";
  private _playing = false;
  private _playbackRequested = false;
  private _duration = 0;
  private _currentTime = 0;
  private pendingSeekTime: number | null = null;
  private _muted = false;
  private _loop = false;
  private _volume = 1;
  private _playbackRate = 1;
  private _preservesPitch = true;

  private sourceGeneration = 0;
  private playGeneration = 0;
  private disposed = false;
  private readonly activeThumbnailAborts = new Set<() => void>();

  staysActiveInBackground = false;
  timeUpdateEventInterval = 0;
  bufferOptions: { readonly preferredForwardBufferDuration?: number } = {};

  constructor(source: VideoSource, host: WebVideoHost = defaultBrowserVideoHost()) {
    this.host = host;
    if (source !== null) {
      void this.replaceAsync(source).catch(() => {});
    }
  }

  get status(): VideoPlayerStatus {
    return this._status;
  }

  get playing(): boolean {
    return this._playing;
  }

  get duration(): number {
    const live = this.element?.duration;
    if (typeof live === "number" && Number.isFinite(live) && live >= 0) {
      return live;
    }
    return this._duration;
  }

  get currentTime(): number {
    if (this.pendingSeekTime !== null) {
      return clampSeekTime(this.pendingSeekTime, this.duration);
    }
    const live = this.element?.currentTime;
    if (typeof live === "number" && Number.isFinite(live) && live >= 0) {
      return live;
    }
    return this._currentTime;
  }

  set currentTime(seconds: number) {
    const clamped = clampSeekTime(seconds, this.duration);
    this._currentTime = clamped;
    const el = this.element;
    if (!el) {
      this.pendingSeekTime = clamped;
      return;
    }
    let applied = false;
    try {
      el.currentTime = clamped;
      applied = true;
    } catch {
      // Browsers reject seeks before metadata loads; re-apply once loadedmetadata fires.
    }
    this.pendingSeekTime = applied && el.readyState >= HAVE_METADATA ? null : clamped;
  }

  get muted(): boolean {
    return this._muted;
  }

  set muted(value: boolean) {
    this._muted = Boolean(value);
    if (this.element) this.element.muted = this._muted;
  }

  get loop(): boolean {
    return this._loop;
  }

  set loop(value: boolean) {
    this._loop = Boolean(value);
    if (this.element) this.element.loop = this._loop;
  }

  get volume(): number {
    return this._volume;
  }

  set volume(value: number) {
    if (!Number.isFinite(value)) return;
    this._volume = Math.max(0, Math.min(1, value));
    if (this.element) this.element.volume = this._volume;
  }

  get playbackRate(): number {
    return this._playbackRate;
  }

  set playbackRate(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this._playbackRate = rate;
    if (this.element) {
      this.element.defaultPlaybackRate = rate;
      this.element.playbackRate = rate;
    }
  }

  get preservesPitch(): boolean {
    return this._preservesPitch;
  }

  set preservesPitch(value: boolean) {
    this._preservesPitch = Boolean(value);
    if (this.element && "preservesPitch" in this.element) {
      this.element.preservesPitch = this._preservesPitch;
    }
  }

  private emit<Name extends keyof VideoPlayerEvents>(
    name: Name,
    event: VideoPlayerEvents[Name],
  ): void {
    if (this.disposed) return;
    const subscribers = [...this.listeners[name]];
    for (const listener of subscribers) {
      listener(event);
    }
  }

  private setStatus(next: VideoPlayerStatus): void {
    if (this._status === next) return;
    this._status = next;
    this.emit("statusChange", { status: next });
  }

  private setPlaying(next: boolean): void {
    if (this._playing === next) return;
    this._playing = next;
    this.emit("playingChange", { isPlaying: next });
  }

  private setPlaybackRequested(next: boolean): void {
    if (this._playbackRequested === next) return;
    this._playbackRequested = next;
    this.emit("playbackRequestedChange", { isPlaybackRequested: next });
  }

  private syncElementProperties(el: WebVideoElementLike): void {
    el.muted = this._muted;
    el.loop = this._loop;
    el.volume = this._volume;
    el.defaultPlaybackRate = this._playbackRate;
    el.playbackRate = this._playbackRate;
    el.playsInline = true;
    if ("preservesPitch" in el) {
      el.preservesPitch = this._preservesPitch;
    }
  }

  private clearMedia(el: WebVideoElementLike): void {
    try {
      el.pause();
      el.removeAttribute("src");
      el.load();
    } catch {
      // Detached elements may no longer accept media operations.
    }
  }

  private detachCurrentElement(preservePosition: boolean): void {
    const previous = this.element;
    this.detachElementListeners?.();
    this.detachElementListeners = null;
    this.element = null;
    if (!previous) return;
    if (
      this.pendingSeekTime === null &&
      Number.isFinite(previous.currentTime) &&
      previous.currentTime >= 0
    ) {
      this._currentTime = previous.currentTime;
      if (preservePosition && this._currentTime > 0) {
        this.pendingSeekTime = this._currentTime;
      }
    }
    this.clearMedia(previous);
  }

  private bindElement(el: WebVideoElementLike): void {
    if (this.element === el) {
      this.syncElementProperties(el);
      return;
    }
    this.detachCurrentElement(true);
    this.element = el;
    this.syncElementProperties(el);

    const onEvent = (event: Event) => {
      if (this.disposed || this.element !== el) return;
      if (this.resolvedUrl === null && this.pendingSeekTime === null) return;
      this.handleMediaEvent(el, event.type);
    };
    for (const type of TRACKED_VIDEO_EVENTS) {
      el.addEventListener(type, onEvent);
    }
    this.detachElementListeners = () => {
      for (const type of TRACKED_VIDEO_EVENTS) {
        el.removeEventListener(type, onEvent);
      }
    };

    if (this.resolvedUrl !== null) {
      this.applyUrlToElement(el, this.resolvedUrl);
      if (this._playbackRequested) {
        this.startElementPlay(el);
      }
    } else if (this.pendingSeekTime !== null && el.readyState >= HAVE_METADATA) {
      this.applyPendingSeek(el);
    }
  }

  private applyPendingSeek(el: WebVideoElementLike): void {
    const pending = this.pendingSeekTime;
    if (pending === null) return;
    const target = clampSeekTime(pending, this.duration);
    try {
      el.currentTime = target;
      this._currentTime = target;
      this.pendingSeekTime = null;
    } catch {
      // Retry when metadata/data becomes ready.
    }
  }

  private applyUrlToElement(el: WebVideoElementLike, url: string): void {
    el.preload = "metadata";
    el.src = url;
    this.syncElementProperties(el);
    try {
      el.load();
    } catch {
      // Synthetic elements in tests may not implement full media loading.
    }
  }

  private ensureHeadlessElement(): WebVideoElementLike | null {
    if (this.disposed) return null;
    if (this.element) return this.element;
    const created = this.host.createVideo();
    if (!created) return null;
    this.bindElement(created);
    return created;
  }

  private handleMediaEvent(el: WebVideoElementLike, type: string): void {
    if (Number.isFinite(el.duration) && el.duration >= 0) {
      this._duration = el.duration;
    }
    if (
      this.pendingSeekTime === null &&
      type !== "loadstart" &&
      type !== "durationchange" &&
      Number.isFinite(el.currentTime) &&
      el.currentTime >= 0
    ) {
      this._currentTime = el.currentTime;
    }

    switch (type) {
      case "loadstart":
        if (this.resolvedUrl !== null && this._status === "idle") {
          this.setStatus("loading");
        }
        break;
      case "durationchange":
        if (this.pendingSeekTime !== null && el.readyState >= HAVE_METADATA) {
          this.applyPendingSeek(el);
        }
        break;
      case "loadedmetadata":
        this.applyPendingSeek(el);
        if (this._status !== "error") {
          this.setStatus("readyToPlay");
        }
        break;
      case "loadeddata":
      case "canplay":
      case "canplaythrough":
        if (this.pendingSeekTime !== null) {
          this.applyPendingSeek(el);
        }
        if (this._status !== "error") {
          this.setStatus("readyToPlay");
        }
        break;
      case "play":
        this.setPlaybackRequested(true);
        break;
      case "playing":
        if (this._status !== "error") {
          this.setStatus("readyToPlay");
        }
        this.setPlaybackRequested(true);
        this.setPlaying(true);
        break;
      case "waiting":
        this.setPlaying(false);
        break;
      case "pause":
        this.setPlaying(false);
        this.setPlaybackRequested(false);
        break;
      case "ended":
        this.setPlaying(false);
        this.setPlaybackRequested(false);
        this.emit("playToEnd", undefined);
        break;
      case "error":
        this.playGeneration += 1;
        this.setPlaying(false);
        this.setPlaybackRequested(false);
        this.setStatus("error");
        break;
    }
  }

  private startElementPlay(el: WebVideoElementLike): void {
    const requestId = ++this.playGeneration;
    let pending: Promise<void> | undefined;
    try {
      pending = el.play();
    } catch (error) {
      this.handlePlayRejection(requestId, el, error);
      return;
    }
    if (pending && typeof pending.then === "function") {
      void pending.then(
        () => {
          if (this.disposed || this.element !== el || this.playGeneration !== requestId) return;
          if (!el.paused && !el.ended) {
            if (this._status !== "error") this.setStatus("readyToPlay");
            this.setPlaying(true);
          }
        },
        (error: unknown) => {
          this.handlePlayRejection(requestId, el, error);
        },
      );
    }
  }

  private handlePlayRejection(requestId: number, el: WebVideoElementLike, error: unknown): void {
    if (this.disposed || this.element !== el || this.playGeneration !== requestId) return;
    this.setPlaying(false);
    this.setPlaybackRequested(false);
    if (!isNonFatalPlayRejection(error)) {
      this.setStatus("error");
    }
  }

  private cancelThumbnails(): void {
    for (const abort of this.activeThumbnailAborts) {
      abort();
    }
    this.activeThumbnailAborts.clear();
  }

  private revokeOwnedUrl(): void {
    const revoke = this.revokeResolvedUrl;
    this.revokeResolvedUrl = null;
    revoke?.();
  }

  /** Internal: attach a mounted `<video>` DOM node rendered by `<VideoView>`. */
  attachVideoElement(el: WebVideoElementLike): void {
    if (this.disposed) return;
    this.bindElement(el);
  }

  /** Internal: detach a `<video>` DOM node when `<VideoView>` unmounts or swaps players. */
  detachVideoElement(el: WebVideoElementLike): void {
    if (this.element !== el) return;
    this.pause();
    this.detachCurrentElement(false);
  }

  play(): void {
    if (this.disposed || this.resolvedUrl === null || this._status === "error") return;
    const el = this.ensureHeadlessElement();
    if (!el) return;
    if (el.ended) {
      this.currentTime = 0;
    }
    this.setPlaybackRequested(true);
    this.startElementPlay(el);
  }

  pause(): void {
    this.playGeneration += 1;
    const el = this.element;
    if (el) {
      try {
        el.pause();
      } catch {}
    }
    this.setPlaying(false);
    this.setPlaybackRequested(false);
  }

  async replaceAsync(source: VideoSource): Promise<void> {
    if (this.disposed) {
      throw new Error("Video player has been released.");
    }
    const generation = ++this.sourceGeneration;
    this.playGeneration += 1;
    this.cancelThumbnails();
    this.setPlaying(false);
    this.setPlaybackRequested(false);
    this._duration = 0;
    this._currentTime = 0;
    this.pendingSeekTime = null;

    const uri = source === null ? null : sourceUriOf(source);
    if (uri === null || /^file:/i.test(uri)) {
      const hadSource = this.resolvedUrl !== null;
      this.resolvedUrl = null;
      if (hadSource && this.element) this.clearMedia(this.element);
      this.revokeOwnedUrl();
    }

    if (source === null) {
      this.setStatus("idle");
      this.emit("sourceChange", { source: null });
      return;
    }

    if (uri === null) {
      this.setStatus("error");
      throw new Error("Video source URI is empty.");
    }

    this.setStatus("loading");
    let nextUrl = uri;
    let nextRevoke: (() => void) | null = null;
    if (/^file:/i.test(uri)) {
      if (!this.host.resolveFileUri) {
        this.setStatus("error");
        throw new Error("Local file playback is unavailable.");
      }
      try {
        const resolved = await this.host.resolveFileUri(uri);
        nextUrl = resolved.url;
        nextRevoke = resolved.revoke;
      } catch (error) {
        if (!this.disposed && this.sourceGeneration === generation) {
          this.setStatus("error");
        }
        throw error;
      }
      if (this.disposed || this.sourceGeneration !== generation) {
        nextRevoke();
        return;
      }
    }

    this.revokeOwnedUrl();
    this.resolvedUrl = nextUrl;
    this.revokeResolvedUrl = nextRevoke;

    if (this.element) {
      this.applyUrlToElement(this.element, nextUrl);
    }
    this.emit("sourceChange", { source });
  }

  async generateThumbnailsAsync(
    times: ReadonlyArray<number>,
    options?: { readonly maxWidth?: number; readonly maxHeight?: number },
  ): Promise<Array<VideoThumbnail>> {
    if (this.disposed) return [];
    if (times.length === 0) return [];
    const url = this.resolvedUrl;
    if (url === null) {
      throw new Error("No video source is loaded.");
    }
    const generation = this.sourceGeneration;
    return extractWebVideoThumbnails({
      host: this.host,
      url,
      times,
      options,
      isStale: () => this.disposed || this.sourceGeneration !== generation,
      registerAbort: (abort) => {
        this.activeThumbnailAborts.add(abort);
        return () => {
          this.activeThumbnailAborts.delete(abort);
        };
      },
    });
  }

  addListener<Name extends keyof VideoPlayerEvents>(
    name: Name,
    listener: (event: VideoPlayerEvents[Name]) => void,
  ): VideoSubscription {
    if (this.disposed) return { remove() {} };
    const bucket = this.listeners[name];
    bucket.add(listener);
    return {
      remove() {
        bucket.delete(listener);
      },
    };
  }

  release(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sourceGeneration += 1;
    this.playGeneration += 1;
    this.cancelThumbnails();
    this.detachCurrentElement(false);
    this.resolvedUrl = null;
    this.revokeOwnedUrl();
    this.pendingSeekTime = null;
    this._playing = false;
    this._playbackRequested = false;
    this.listeners.playingChange.clear();
    this.listeners.playbackRequestedChange.clear();
    this.listeners.statusChange.clear();
    this.listeners.sourceChange.clear();
    this.listeners.playToEnd.clear();
  }
}
