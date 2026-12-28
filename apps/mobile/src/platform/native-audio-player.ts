import type {
  AttachmentAudio,
  PlaybackUpdate,
} from "../../native/attachment-audio/AttachmentAudio.native";
import type { AudioSource, AudioStatus, PlaybackListener } from "./audio-status";

const idle: AudioStatus = {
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
const playbackError = "E_PLAYBACK";
const owners = new WeakMap<AttachmentAudio, AudioPlayer>();
let sequence = 0;
const uriOf = (source: AudioSource) => (typeof source === "string" ? source : source?.uri);

export class AudioPlayer {
  readonly id = ++sequence;
  private uri: string | undefined;
  private sourceId = 0;
  private speed = 1;
  private requested = false;
  private released = false;
  private status = idle;
  private listeners = new Set<PlaybackListener>();
  private unsubscribe?: () => void;
  private removeRemote?: () => void;
  private revision = 0;
  private seeks = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();

  constructor(
    private readonly host: AttachmentAudio,
    source?: AudioSource,
    private readonly interval = 500,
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
  get currentTime() {
    return this.status.currentTime;
  }
  get duration() {
    return this.status.duration;
  }
  get playbackRate() {
    return this.speed;
  }

  private publish(next: AudioStatus) {
    this.status = next;
    for (const listener of this.listeners) listener(next);
  }

  private cancelSeeks() {
    for (const pending of this.seeks.values()) pending.reject(new Error("Audio seek interrupted."));
    this.seeks.clear();
  }

  private update(event: PlaybackUpdate) {
    if (!this.sourceId || event.sourceId !== this.sourceId || this.status.error) return;
    if (!event.failed && (event.revision !== this.revision || this.status.didJustFinish)) return;
    if (event.failed || event.finished || event.interrupted) this.requested = false;
    for (const [ticket, pending] of this.seeks) {
      if (ticket <= event.completedSeek) {
        this.seeks.delete(ticket);
        pending.resolve();
      }
    }
    if (event.failed || event.finished) this.cancelSeeks();
    if (event.failed) this.clearLockScreenControls();
    const waiting = this.requested && (!event.playing || event.buffering);
    const playing = this.requested && !waiting;
    this.publish({
      playing,
      isLoaded: event.prepared && !event.failed,
      currentTime: event.position,
      duration: event.duration,
      didJustFinish: event.finished,
      playbackState: event.failed
        ? "failed"
        : event.finished
          ? "ended"
          : event.prepared
            ? "ready"
            : "loading",
      isBuffering: waiting,
      reasonForWaitingToPlay: waiting ? "buffering" : "",
      timeControlStatus: playing ? "playing" : waiting ? "waiting" : "paused",
      error: event.failed ? playbackError : null,
    });
  }

  // A render can be discarded. Allocate native resources only after a subscription or command.
  private prepare() {
    if (this.released || !this.uri) return false;
    if (!this.sourceId) {
      this.unsubscribe ??= this.host.onStatus((event) => this.update(event));
      this.revision = 0;
      this.sourceId = this.host.load(this.uri, this.interval);
    }
    return true;
  }

  addListener(_name: "playbackStatusUpdate", listener: PlaybackListener) {
    if (!this.released) {
      this.listeners.add(listener);
      this.prepare();
    }
    return {
      remove: () => {
        this.listeners.delete(listener);
      },
    };
  }

  play() {
    if (!this.prepare() || this.status.error) return;
    this.requested = true;
    this.host.play(this.sourceId, this.speed, ++this.revision);
    if (this.status.didJustFinish)
      this.publish({
        ...this.status,
        didJustFinish: false,
        playbackState: "ready",
        isBuffering: true,
        timeControlStatus: "waiting",
      });
  }

  pause(_deactivateSession?: boolean) {
    if (!this.requested) return;
    this.requested = false;
    this.host.pause(this.sourceId, ++this.revision);
  }

  setPlaybackRate(rate: number, _pitch?: string) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this.speed = rate;
    if (this.sourceId) this.host.rate(this.sourceId, rate);
  }

  async seekTo(seconds: number) {
    if (!Number.isFinite(seconds) || !this.prepare() || this.status.error)
      throw new Error("Cannot seek audio.");
    const ticket = ++this.revision;
    return new Promise<void>((resolve, reject) => {
      this.seeks.set(ticket, { resolve, reject });
      this.host.seek(this.sourceId, Math.max(0, seconds), ticket);
      if (this.status.didJustFinish)
        this.publish({ ...this.status, didJustFinish: false, playbackState: "ready" });
    });
  }

  private clear() {
    this.clearLockScreenControls();
    const old = this.sourceId;
    this.sourceId = 0;
    this.requested = false;
    this.cancelSeeks();
    if (old) this.host.dispose(old);
  }

  replace(source: AudioSource) {
    if (this.released) return;
    const resume = this.requested;
    this.clear();
    this.uri = uriOf(source);
    this.publish(idle);
    if (resume) this.play();
    else if (this.listeners.size) this.prepare();
  }

  release() {
    if (this.released) return;
    this.released = true;
    this.listeners.clear();
    this.clear();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.status = idle;
  }
  remove() {
    this.release();
  }
  setActiveForLockScreen(active: boolean, metadata?: { title?: string; artist?: string }) {
    if (!active) return this.clearLockScreenControls();
    if (this.status.error || !this.prepare()) return;
    const previous = owners.get(this.host);
    if (previous !== this) {
      previous?.clearLockScreenControls();
      owners.set(this.host, this);
      const remove = this.host.onRemote(({ sourceId, playing }) => {
        if (this.removeRemote !== remove || this.sourceId !== sourceId) return;
        if (playing) this.play();
        else this.pause();
      });
      this.removeRemote = remove;
    }
    this.host.lockScreen(this.sourceId, true, {
      title: metadata?.title ?? "",
      artist: metadata?.artist ?? "",
    });
  }

  clearLockScreenControls() {
    if (owners.get(this.host) !== this) return;
    owners.delete(this.host);
    const remove = this.removeRemote;
    this.removeRemote = undefined;
    remove?.();
    this.host.lockScreen(this.sourceId, false, { title: "", artist: "" });
  }
}
