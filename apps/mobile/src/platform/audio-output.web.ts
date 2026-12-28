import type { AudioSource, AudioStatus, PlaybackListener } from "./audio-status";
import {
  webMediaSession,
  type LockScreenMetadata,
  type WebMediaSessionController,
} from "./media-session.web";

const empty: AudioStatus = {
  playing: false,
  isLoaded: false,
  currentTime: 0,
  duration: 0,
  didJustFinish: false,
  playbackState: "idle",
  isBuffering: false,
  reasonForWaitingToPlay: "",
  timeControlStatus: "paused",
  error: null,
};

let nextId = 1;
const uriOf = (source: AudioSource) => (typeof source === "string" ? source : source?.uri);

export class AudioPlayer {
  readonly id = nextId++;
  private uri: string | undefined;
  private media?: HTMLAudioElement;
  private listeners = new Set<PlaybackListener>();
  private request = 0;
  private requested = false;
  private disposed = false;
  private rate = 1;
  private status = empty;
  private detach?: () => void;
  private lockScreenActive = false;

  constructor(
    source?: AudioSource,
    private readonly create: () => HTMLAudioElement = () => new Audio(),
    private readonly mediaSession: WebMediaSessionController = webMediaSession,
  ) {
    this.uri = uriOf(source);
  }

  get currentStatus() {
    return this.status;
  }
  get playing() {
    return this.status.playing;
  }
  get isLoaded() {
    return this.status.isLoaded;
  }
  get duration() {
    return this.status.duration;
  }
  get currentTime() {
    return this.media?.currentTime ?? 0;
  }
  get playbackRate() {
    return this.rate;
  }

  private publish(next: AudioStatus) {
    this.status = next;
    this.syncLockScreen(next);
    for (const listener of this.listeners) listener(next);
  }

  private syncLockScreen(next: AudioStatus) {
    if (!this.lockScreenActive) return;
    if (next.error) {
      this.clearLockScreenControls();
      return;
    }
    this.mediaSession.setPlaybackState(this, next.playing ? "playing" : "paused");
  }

  private report(kind: string) {
    const media = this.media;
    if (!media || this.disposed || this.status.error || this.status.didJustFinish) return;
    const failed = kind === "error";
    const finished = !failed && (kind === "ended" || media.ended);
    if (failed || finished || (kind === "pause" && media.paused)) this.requested = false;
    const loaded = !failed && media.readyState >= 1;
    const stalled = kind === "waiting" || (kind === "timeupdate" && this.status.isBuffering);
    const waiting =
      this.requested && (stalled || media.paused || media.readyState < 3 || media.seeking);
    const playing = this.requested && !media.paused && !waiting;
    this.publish({
      playing,
      isLoaded: loaded,
      currentTime: media.currentTime,
      duration: Number.isFinite(media.duration) ? media.duration : 0,
      didJustFinish: finished,
      playbackState: failed ? "failed" : finished ? "ended" : loaded ? "ready" : "loading",
      isBuffering: waiting,
      reasonForWaitingToPlay: waiting ? "buffering" : "",
      timeControlStatus: playing ? "playing" : waiting ? "waiting" : "paused",
      error: failed ? media.error?.message || String(media.error?.code ?? "playback") : null,
    });
  }

  // Inline previews start without a source. Opening a file preview subscribes to
  // duration changes, but an abandoned React render must never start a download.
  private prepare() {
    if (this.media || this.disposed || !this.uri) return this.media;
    const media = this.create();
    this.media = media;
    const update = (event: Event) => this.report(event.type);
    const events = [
      "loadedmetadata",
      "durationchange",
      "canplay",
      "playing",
      "pause",
      "waiting",
      "timeupdate",
      "seeking",
      "seeked",
      "ended",
      "error",
    ];
    for (const name of events) media.addEventListener(name, update);
    this.detach = () => {
      for (const name of events) media.removeEventListener(name, update);
    };
    media.preload = "metadata";
    media.defaultPlaybackRate = this.rate;
    media.src = this.uri;
    media.playbackRate = this.rate;
    return media;
  }

  play() {
    const media = this.prepare();
    if (!media || this.status.error) return;
    if (this.status.didJustFinish) {
      media.currentTime = 0;
      this.status = empty;
    }
    const id = ++this.request;
    this.requested = true;
    void media.play().catch(() => {
      if (this.request === id) this.report("error");
    });
    this.report("play");
  }

  pause(_deactivateSession?: boolean) {
    this.request++;
    this.requested = false;
    this.media?.pause();
    if (this.status.playing || this.status.isBuffering) this.report("pause");
  }

  async seekTo(seconds: number) {
    const media = this.prepare();
    if (!media || !Number.isFinite(seconds)) throw new Error("Cannot seek audio.");
    media.currentTime = Math.max(
      0,
      Number.isFinite(media.duration) ? Math.min(seconds, media.duration) : seconds,
    );
    if (this.status.didJustFinish) this.status = empty;
    this.report("seek");
  }

  setPlaybackRate(rate: number, _pitch?: string) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    if (this.media) this.media.playbackRate = rate;
    this.rate = rate;
  }

  private clear() {
    this.request++;
    this.requested = false;
    this.detach?.();
    this.detach = undefined;
    const media = this.media;
    this.media = undefined;
    if (!media) return;
    media.pause();
    media.removeAttribute("src");
    media.load();
  }

  replace(source: AudioSource) {
    if (this.disposed) return;
    const resume = this.requested;
    this.clear();
    this.uri = uriOf(source);
    this.publish(empty);
    if (resume) this.play();
    else if (this.listeners.size) this.prepare();
  }

  addListener(_name: "playbackStatusUpdate", listener: PlaybackListener) {
    if (!this.disposed) {
      this.listeners.add(listener);
      this.prepare();
    }
    return {
      remove: () => {
        this.listeners.delete(listener);
      },
    };
  }

  remove() {
    this.release();
  }
  release() {
    this.disposed = true;
    this.listeners.clear();
    this.clearLockScreenControls();
    this.clear();
    this.status = empty;
  }

  setActiveForLockScreen(active: boolean, metadata?: LockScreenMetadata, _options?: unknown) {
    if (!active) {
      this.clearLockScreenControls();
      return;
    }
    if (this.disposed || this.status.error) return;
    this.lockScreenActive = true;
    this.mediaSession.activate(
      this,
      {
        onPlay: () => this.play(),
        onPause: () => this.pause(),
      },
      metadata,
      this.status.playing ? "playing" : "paused",
    );
  }

  clearLockScreenControls() {
    this.lockScreenActive = false;
    this.mediaSession.clear(this);
  }
}

export const createAudioPlayer = (source?: AudioSource, _options?: unknown) =>
  new AudioPlayer(source);
