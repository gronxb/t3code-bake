import { NotInThisVersionError } from "./absent/errors";
import type { AudioStatus, AudioSource } from "./audio-status";

const SILENT: AudioStatus = {
  playing: false,
  isLoaded: false,
  currentTime: 0,
  duration: 0,
  didJustFinish: false,
  playbackState: "failed",
  isBuffering: false,
  reasonForWaitingToPlay: "",
  timeControlStatus: "paused",
  error: new NotInThisVersionError("Sound").message,
};

export class AudioPlayer {
  readonly id = 0;
  currentTime = 0;
  readonly duration = 0;
  readonly playing = false;
  readonly isLoaded = false;
  readonly playbackRate: number = 1;
  readonly currentStatus = SILENT;
  play(): void {}
  pause(_deactivateSession?: boolean): void {}
  remove(): void {}
  release(): void {}
  replace(_source: unknown): void {}
  seekTo = async (_seconds: number): Promise<void> => {};
  setPlaybackRate(_rate: number, _pitch?: string): void {}
  setActiveForLockScreen(..._arguments: ReadonlyArray<unknown>): void {}
  clearLockScreenControls(): void {}
  /** Tells the error once, so nobody waits for the end of a sound that never starts. */
  addListener(_name: "playbackStatusUpdate", listener: (status: AudioStatus) => void) {
    let subscribed = true;
    queueMicrotask(() => {
      if (subscribed) listener(SILENT);
    });
    return {
      remove() {
        subscribed = false;
      },
    };
  }
}
export const createAudioPlayer = (_source?: AudioSource, _options?: unknown) => new AudioPlayer();
