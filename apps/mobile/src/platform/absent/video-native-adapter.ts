import type {
  VideoPlaybackOptions,
  VideoPlayer as NativeVideoPlayerModule,
  VideoPlayerEvent,
} from "../../../native/video-player/VideoPlayer.native";
import { NotInThisVersionError } from "./errors";

export type VideoThumbnail = {
  readonly uri?: string;
  readonly width: number;
  readonly height: number;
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

export interface VideoProgressSnapshot {
  readonly currentTime: number;
  readonly duration: number;
}

export interface VideoTransportSnapshot {
  readonly status: VideoPlayerStatus;
  readonly playing: boolean;
  readonly playbackRequested: boolean;
  readonly ended: boolean;
}

const ALLOWED_VIDEO_SCHEMES = new Set(["http", "https", "file", "content"]);
const DEFAULT_THUMBNAIL_MAX_EDGE = 480;

export function normalizeNativeVideoSource(source: VideoSource): string | null {
  if (source === null) return null;
  const raw = typeof source === "string" ? source : source.uri;
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Video source URI is empty.");
  }
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  const scheme = match?.[1]?.toLowerCase();
  if (!scheme || !ALLOWED_VIDEO_SCHEMES.has(scheme)) {
    throw new Error(`Unsupported video URI scheme in "${trimmed}".`);
  }
  return trimmed;
}

function normalizeStatus(raw: string | undefined): VideoPlayerStatus | null {
  if (raw === "idle" || raw === "loading" || raw === "readyToPlay" || raw === "error") {
    return raw;
  }
  return null;
}

type ListenerMap = {
  [K in keyof VideoPlayerEvents]: Set<(event: VideoPlayerEvents[K]) => void>;
};

export interface NativeVideoAdapterRegistry {
  createPlayer(source: VideoSource, options?: { readonly lazy?: boolean }): NativeVideoPlayer;
}

export class NativeVideoPlayer {
  private _id: number;
  private readonly allocateId: () => number;
  private readonly initialSource: VideoSource;
  private initialLoadStarted = false;

  private readonly getNative: () => NativeVideoPlayerModule | null;
  private readonly onDispose: (id: number) => void;
  private readonly listeners: ListenerMap = {
    playingChange: new Set(),
    playbackRequestedChange: new Set(),
    statusChange: new Set(),
    sourceChange: new Set(),
    playToEnd: new Set(),
  };
  private readonly progressListeners = new Set<() => void>();
  private readonly transportListeners = new Set<() => void>();

  private activeUri: string | null = null;
  private activeSource: VideoSource = null;
  private _status: VideoPlayerStatus = "idle";
  private _playing = false;
  private _playbackRequested = false;
  private _ended = false;
  private _duration = 0;
  private _currentTime = 0;
  private _progressSnapshot: VideoProgressSnapshot | null = null;
  private _transportSnapshot: VideoTransportSnapshot = {
    status: "idle",
    playing: false,
    playbackRequested: false,
    ended: false,
  };
  private _muted = false;
  private _loop = false;
  private _volume = 1;
  private _playbackRate = 1;
  private _preservesPitch = true;

  private sourceGeneration = 0;
  private emittedSourceGeneration = 0;
  private disposed = false;

  staysActiveInBackground = false;
  timeUpdateEventInterval = 0;
  bufferOptions: { readonly preferredForwardBufferDuration?: number } = {};

  constructor(
    initialId: number,
    allocateId: () => number,
    source: VideoSource,
    getNative: () => NativeVideoPlayerModule | null,
    onDispose: (id: number) => void,
  ) {
    this._id = initialId;
    this.allocateId = allocateId;
    this.initialSource = source;
    this.getNative = getNative;
    this.onDispose = onDispose;
    if (initialId > 0 && source !== null) {
      this.initialLoadStarted = true;
      void this.replaceAsync(source).catch(() => {});
    }
  }

  get id(): number {
    return this._id;
  }

  /** Allocates the native handle on first real mount/use (avoids StrictMode double-init leaks). */
  ensureHandle(): number {
    if (this.disposed) return this._id;
    if (this._id === 0) {
      this._id = this.allocateId();
      if (this._id > 0) {
        this.pushOptions({
          muted: this._muted,
          looping: this._loop,
          volume: this._volume,
          playbackRate: this._playbackRate,
          preservesPitch: this._preservesPitch,
        });
        if (!this.initialLoadStarted && this.initialSource !== null) {
          this.initialLoadStarted = true;
          void this.replaceAsync(this.initialSource).catch(() => {});
        }
      }
    }
    return this._id;
  }

  get status(): VideoPlayerStatus {
    return this._status;
  }

  get playing(): boolean {
    return this._playing;
  }

  get duration(): number {
    return this._duration;
  }

  get currentTime(): number {
    return this._currentTime;
  }

  get ended(): boolean {
    return this._ended;
  }

  set currentTime(seconds: number) {
    this.seek(seconds);
  }

  getProgressSnapshot(): VideoProgressSnapshot {
    return (this._progressSnapshot ??= {
      currentTime: this._currentTime,
      duration: this._duration,
    });
  }

  subscribeProgress(listener: () => void): () => void {
    if (this.disposed) return () => {};
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  getTransportSnapshot(): VideoTransportSnapshot {
    return this._transportSnapshot;
  }

  subscribeTransport(listener: () => void): () => void {
    if (this.disposed) return () => {};
    this.transportListeners.add(listener);
    return () => {
      this.transportListeners.delete(listener);
    };
  }

  private publishProgress(currentTime: number, duration: number): void {
    if (this._currentTime === currentTime && this._duration === duration) return;
    this._currentTime = currentTime;
    this._duration = duration;
    // Native controls never read JS progress, so allocate a snapshot only on demand.
    this._progressSnapshot = null;
    if (this.disposed || this.progressListeners.size === 0) return;
    for (const listener of this.progressListeners) {
      listener();
    }
  }

  private publishTransport(): void {
    const prev = this._transportSnapshot;
    if (
      prev.status === this._status &&
      prev.playing === this._playing &&
      prev.playbackRequested === this._playbackRequested &&
      prev.ended === this._ended
    ) {
      return;
    }
    this._transportSnapshot = {
      status: this._status,
      playing: this._playing,
      playbackRequested: this._playbackRequested,
      ended: this._ended,
    };
    if (this.disposed || this.transportListeners.size === 0) return;
    for (const listener of this.transportListeners) {
      listener();
    }
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds)) return;
    const clamped =
      this._duration > 0 ? Math.max(0, Math.min(seconds, this._duration)) : Math.max(0, seconds);
    this._ended = false;
    this.publishTransport();
    this.publishProgress(clamped, this._duration);
    if (!this.disposed && this.id > 0) {
      this.getNative()?.seek(this.id, clamped);
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  set muted(value: boolean) {
    this._muted = Boolean(value);
    this.pushOptions({ muted: this._muted });
  }

  get loop(): boolean {
    return this._loop;
  }

  set loop(value: boolean) {
    this._loop = Boolean(value);
    this.pushOptions({ looping: this._loop });
  }

  get volume(): number {
    return this._volume;
  }

  set volume(value: number) {
    if (!Number.isFinite(value)) return;
    this._volume = Math.max(0, Math.min(1, value));
    this.pushOptions({ volume: this._volume });
  }

  get playbackRate(): number {
    return this._playbackRate;
  }

  set playbackRate(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this._playbackRate = rate;
    this.pushOptions({ playbackRate: this._playbackRate });
  }

  get preservesPitch(): boolean {
    return this._preservesPitch;
  }

  set preservesPitch(value: boolean) {
    this._preservesPitch = Boolean(value);
    this.pushOptions({ preservesPitch: this._preservesPitch });
  }

  private pushOptions(options: VideoPlaybackOptions): void {
    if (this.disposed || this.id <= 0) return;
    this.getNative()?.configure(this.id, options);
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
    this.publishTransport();
    this.emit("statusChange", { status: next });
  }

  private setPlaying(next: boolean): void {
    if (next && this._ended) {
      this._ended = false;
      this.publishTransport();
    }
    if (this._playing === next) return;
    this._playing = next;
    this.publishTransport();
    this.emit("playingChange", { isPlaying: next });
  }

  private setPlaybackRequested(next: boolean): void {
    if (next && this._ended) {
      this._ended = false;
      this.publishTransport();
    }
    if (this._playbackRequested === next) return;
    this._playbackRequested = next;
    this.publishTransport();
    this.emit("playbackRequestedChange", { isPlaybackRequested: next });
  }

  /** Internal: route a multiplexed native event to this player instance. */
  handleNativeEvent(event: VideoPlayerEvent): void {
    if (this.disposed) return;
    let nextDuration = this._duration;
    let nextTime = this._currentTime;
    if (
      typeof event.duration === "number" &&
      Number.isFinite(event.duration) &&
      event.duration >= 0
    ) {
      nextDuration = event.duration;
    }
    if (
      typeof event.currentTime === "number" &&
      Number.isFinite(event.currentTime) &&
      event.currentTime >= 0
    ) {
      nextTime = event.currentTime;
    }
    this.publishProgress(nextTime, nextDuration);

    switch (event.kind) {
      case "status": {
        const parsed = normalizeStatus(event.status);
        if (parsed) {
          if (parsed === "error") {
            this._ended = false;
            this.setPlaying(false);
            this.setPlaybackRequested(false);
          }
          this.setStatus(parsed);
        }
        break;
      }
      case "playing":
        if (typeof event.active === "boolean") {
          this.setPlaying(event.active);
        }
        break;
      case "requested":
        if (typeof event.active === "boolean") {
          this.setPlaybackRequested(event.active);
        }
        break;
      case "source":
        if (
          this.activeSource !== null &&
          event.uri === this.activeUri &&
          this.emittedSourceGeneration !== this.sourceGeneration
        ) {
          this.emittedSourceGeneration = this.sourceGeneration;
          this.emit("sourceChange", { source: this.activeSource });
        }
        break;
      case "ended":
        this._ended = true;
        this.publishTransport();
        this.setPlaying(false);
        this.setPlaybackRequested(false);
        this.emit("playToEnd", undefined);
        break;
      case "progress":
      case "size":
        break;
    }
  }

  play(): void {
    if (this.disposed || this.id <= 0 || this.activeUri === null || this._status === "error")
      return;
    const host = this.getNative();
    if (!host) return;
    this._ended = false;
    this.publishTransport();
    this.setPlaybackRequested(true);
    host.play(this.id);
  }

  pause(): void {
    if (this.disposed || this.id <= 0) return;
    this.setPlaying(false);
    this.setPlaybackRequested(false);
    this.getNative()?.pause(this.id);
  }

  async replaceAsync(source: VideoSource): Promise<void> {
    if (this.disposed) {
      throw new Error("Video player has been released.");
    }
    this.initialLoadStarted = true;
    const id = this.ensureHandle();
    const host = this.getNative();
    if (!host || id <= 0) {
      this._ended = false;
      this.setStatus("error");
      throw new NotInThisVersionError("Video");
    }

    const generation = ++this.sourceGeneration;
    this._ended = false;
    this.publishTransport();
    this.setPlaying(false);
    this.setPlaybackRequested(false);
    this.publishProgress(0, 0);

    if (source === null) {
      this.activeUri = null;
      this.activeSource = null;
      host.clear(id);
      this.setStatus("idle");
      this.emittedSourceGeneration = generation;
      this.emit("sourceChange", { source: null });
      return;
    }

    let uri: string | null;
    try {
      uri = normalizeNativeVideoSource(source);
    } catch (error) {
      // Stop any previously loaded playback before surfacing invalid replacement.
      this.activeUri = null;
      this.activeSource = null;
      host.clear(id);
      this.setStatus("error");
      throw error;
    }
    if (uri === null) return;

    this.activeUri = uri;
    this.activeSource = source;
    this.setStatus("loading");
    this.pushOptions({
      muted: this._muted,
      looping: this._loop,
      volume: this._volume,
      playbackRate: this._playbackRate,
      preservesPitch: this._preservesPitch,
    });

    try {
      await host.load(id, uri);
    } catch (error) {
      if (!this.disposed && this.sourceGeneration === generation) {
        this.activeUri = null;
        this.activeSource = null;
        host.clear(id);
        this.setStatus("error");
      }
      throw error;
    }

    if (this.disposed || this.sourceGeneration !== generation) return;
    if (this.emittedSourceGeneration !== generation) {
      this.emittedSourceGeneration = generation;
      this.emit("sourceChange", { source });
    }
  }

  async generateThumbnailsAsync(
    times: ReadonlyArray<number>,
    options?: { readonly maxWidth?: number; readonly maxHeight?: number },
  ): Promise<Array<VideoThumbnail>> {
    if (this.disposed || times.length === 0) return [];
    const host = this.getNative();
    if (!host) {
      throw new NotInThisVersionError("Video");
    }
    const uri = this.activeUri;
    if (uri === null) {
      throw new Error("No video source is loaded.");
    }
    const generation = this.sourceGeneration;
    const maxEdge = Math.max(
      1,
      Math.round(
        Math.min(
          options?.maxWidth && options.maxWidth > 0 ? options.maxWidth : DEFAULT_THUMBNAIL_MAX_EDGE,
          options?.maxHeight && options.maxHeight > 0
            ? options.maxHeight
            : DEFAULT_THUMBNAIL_MAX_EDGE,
        ),
      ),
    );

    const results: Array<VideoThumbnail> = [];
    for (const rawTime of times) {
      if (this.disposed || this.sourceGeneration !== generation) return [];
      const timeSec = Number.isFinite(rawTime) && rawTime > 0 ? rawTime : 0;
      const frame = await host.thumbnail(uri, timeSec, maxEdge);
      if (this.disposed || this.sourceGeneration !== generation) return [];
      if (frame.width > 0 && frame.height > 0) {
        results.push({
          uri: frame.uri,
          width: frame.width,
          height: frame.height,
        });
      }
    }
    return results;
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
    this.activeUri = null;
    this.activeSource = null;
    this._playing = false;
    this._playbackRequested = false;
    this._ended = false;
    this.listeners.playingChange.clear();
    this.listeners.playbackRequestedChange.clear();
    this.listeners.statusChange.clear();
    this.listeners.sourceChange.clear();
    this.listeners.playToEnd.clear();
    this.progressListeners.clear();
    this.transportListeners.clear();
    if (this.id > 0) {
      try {
        this.getNative()?.release(this.id);
      } catch {}
    }
    this.onDispose(this.id);
  }
}

export function createNativeVideoAdapter(
  getNative: () => NativeVideoPlayerModule | null,
): NativeVideoAdapterRegistry {
  const players = new Map<number, NativeVideoPlayer>();
  let unsubscribe: (() => void) | null = null;
  let fallbackNegativeId = 0;

  const ensureSubscribed = () => {
    if (unsubscribe !== null) return;
    const host = getNative();
    if (!host) return;
    unsubscribe = host.onEvent((event) => {
      players.get(event.playerId)?.handleNativeEvent(event);
    });
  };

  const handleDispose = (id: number) => {
    players.delete(id);
    if (players.size === 0 && unsubscribe !== null) {
      const stop = unsubscribe;
      unsubscribe = null;
      try {
        stop();
      } catch {}
    }
  };

  return {
    createPlayer(source: VideoSource, options?: { readonly lazy?: boolean }): NativeVideoPlayer {
      let playerRef: NativeVideoPlayer | null = null;
      const allocate = (): number => {
        const host = getNative();
        const allocated = host ? host.create() : --fallbackNegativeId;
        if (allocated > 0) {
          ensureSubscribed();
          if (playerRef) players.set(allocated, playerRef);
        }
        return allocated;
      };
      const initialId = options?.lazy ? 0 : allocate();
      const player = new NativeVideoPlayer(initialId, allocate, source, getNative, handleDispose);
      playerRef = player;
      if (initialId > 0) {
        players.set(initialId, player);
      }
      return player;
    },
  };
}
