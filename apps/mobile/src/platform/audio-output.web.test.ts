import { expect, it, vi } from "vite-plus/test";
import { AudioPlayer } from "./audio-output.web";

function pendingPlay() {
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((_, fail) => {
    reject = fail;
  });
  return { promise, reject };
}

function audio() {
  const element = document.createElement("audio");
  let paused = true;
  Object.defineProperties(element, {
    paused: { get: () => paused },
    duration: { value: 12 },
    readyState: { value: 4 },
    play: {
      value: () => {
        paused = false;
        return Promise.resolve();
      },
      configurable: true,
    },
    pause: {
      value: () => {
        paused = true;
      },
    },
    load: { value: () => {} },
  });
  return element;
}

it("opens an inline sound only when requested and reports progress and one finish", async () => {
  const media = audio();
  const create = vi.fn(() => media);
  const player = new AudioPlayer(null, create);
  const listener = vi.fn();
  const sub = player.addListener("playbackStatusUpdate", listener);
  expect(create).not.toHaveBeenCalled();
  player.replace({ uri: "/sample.wav" });
  media.dispatchEvent(new Event("loadedmetadata"));
  expect(player.currentStatus).toMatchObject({ isLoaded: true, duration: 12, playing: false });
  player.play();
  expect(player.playing).toBe(true);
  media.dispatchEvent(new Event("waiting"));
  expect(player.currentStatus.isBuffering).toBe(true);
  media.dispatchEvent(new Event("playing"));
  expect(player.playing).toBe(true);
  player.pause();
  await player.seekTo(18);
  expect(player.currentTime).toBe(12);
  await player.seekTo(-5);
  expect(player.currentTime).toBe(0);
  await expect(player.seekTo(Number.NaN)).rejects.toThrow();
  player.play();
  media.dispatchEvent(new Event("ended"));
  media.dispatchEvent(new Event("pause"));
  expect(listener.mock.calls.filter(([status]) => status.didJustFinish)).toHaveLength(1);
  expect(player.currentStatus.didJustFinish).toBe(true);
  sub.remove();
  listener.mockClear();
  player.play();
  expect(player.currentStatus.didJustFinish).toBe(false);
  expect(listener).not.toHaveBeenCalled();
  player.release();
  expect(media.hasAttribute("src")).toBe(false);
});

it("keeps the rate and ignores late failures after replacing a playing file", async () => {
  const first = audio();
  const second = audio();
  const start = pendingPlay();
  Object.defineProperty(first, "play", { value: () => start.promise });
  const sources = [first, second];
  const reader = new AudioPlayer("one", () => sources.shift()!);
  reader.setPlaybackRate(1.5);
  reader.play();
  reader.replace("two");
  expect(second.playbackRate).toBe(1.5);
  expect(reader.playing).toBe(true);
  start.reject(new Error("interrupted"));
  first.dispatchEvent(new Event("error"));
  await Promise.resolve();
  expect(reader.currentStatus.error).toBeNull();
  second.dispatchEvent(new Event("error"));
  expect(reader.currentStatus.error).toBeTruthy();
  expect(reader.playing).toBe(false);
  reader.release();
  reader.release();
  reader.play();
  expect(second.hasAttribute("src")).toBe(false);
});

it("does not turn a cancelled play request into a failure", async () => {
  const media = audio();
  const start = pendingPlay();
  Object.defineProperty(media, "play", { value: () => start.promise });
  const player = new AudioPlayer("/sample.wav", () => media);
  player.play();
  player.pause();
  start.reject(new Error("cancelled"));
  await Promise.resolve();
  expect(player.currentStatus.error).toBeNull();
  player.release();
});

it("keeps a pending start and a stalled stream distinct from an external pause", () => {
  const media = audio();
  const pending = pendingPlay();
  Object.defineProperty(media, "play", { value: () => pending.promise });
  const player = new AudioPlayer("/speech.wav", () => media);
  player.play();
  expect(player.currentStatus.timeControlStatus).toBe("waiting");
  media.dispatchEvent(new Event("waiting"));
  media.dispatchEvent(new Event("timeupdate"));
  expect(player.currentStatus.isBuffering).toBe(true);
  player.pause();
  expect(player.currentStatus.isBuffering).toBe(false);
  player.release();
});

it("does not report a user pause when the browser pauses at the natural end", () => {
  const media = audio();
  const player = new AudioPlayer("/speech.wav", () => media);
  const listener = vi.fn();
  player.addListener("playbackStatusUpdate", listener);
  player.play();
  listener.mockClear();
  media.pause();
  Object.defineProperty(media, "ended", { value: true });
  media.dispatchEvent(new Event("pause"));
  media.dispatchEvent(new Event("ended"));
  expect(listener).toHaveBeenCalledOnce();
  expect(player.currentStatus.didJustFinish).toBe(true);
  player.release();
});

function stubBrowserMediaSession() {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  const mediaSession = {
    metadata: null as MediaMetadata | null,
    playbackState: "none" as MediaSessionPlaybackState,
    setActionHandler: vi.fn(
      (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        handlers.set(action, handler);
      },
    ),
  };
  class FakeMediaMetadata {
    title: string;
    artist: string;
    album: string;
    artwork: ReadonlyArray<MediaImage>;
    constructor(init: MediaMetadataInit = {}) {
      this.title = init.title ?? "";
      this.artist = init.artist ?? "";
      this.album = init.album ?? "";
      this.artwork = init.artwork ?? [];
    }
  }
  const previousDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
  const previousMetadata = globalThis.MediaMetadata;
  Object.defineProperty(navigator, "mediaSession", {
    configurable: true,
    value: mediaSession,
  });
  Object.defineProperty(globalThis, "MediaMetadata", {
    configurable: true,
    writable: true,
    value: FakeMediaMetadata,
  });
  const restore = () => {
    if (previousDescriptor) Object.defineProperty(navigator, "mediaSession", previousDescriptor);
    else Reflect.deleteProperty(navigator, "mediaSession");
    if (previousMetadata === undefined) Reflect.deleteProperty(globalThis, "MediaMetadata");
    else
      Object.defineProperty(globalThis, "MediaMetadata", {
        configurable: true,
        writable: true,
        value: previousMetadata,
      });
  };
  return { mediaSession, handlers, restore };
}

it("drives lock-screen play/pause, metadata, and cleanup through browser Media Session", () => {
  const { mediaSession, handlers, restore } = stubBrowserMediaSession();
  const media = audio();
  const player = new AudioPlayer("/speech.mp3", () => media);
  const statuses: Array<{ playing: boolean; timeControlStatus: string }> = [];
  player.addListener("playbackStatusUpdate", (status) => {
    statuses.push({ playing: status.playing, timeControlStatus: status.timeControlStatus });
  });
  try {
    player.setActiveForLockScreen(true, { title: "B3Code", artist: "Read aloud" });
    expect(mediaSession.metadata).toMatchObject({ title: "B3Code", artist: "Read aloud" });
    expect(mediaSession.playbackState).toBe("paused");

    player.play();
    expect(player.playing).toBe(true);
    expect(mediaSession.playbackState).toBe("playing");

    handlers.get("pause")?.({ action: "pause" });
    expect(player.playing).toBe(false);
    expect(mediaSession.playbackState).toBe("paused");
    expect(statuses.at(-1)).toEqual({ playing: false, timeControlStatus: "paused" });

    handlers.get("play")?.({ action: "play" });
    expect(player.playing).toBe(true);
    expect(mediaSession.playbackState).toBe("playing");
    expect(statuses.at(-1)).toEqual({ playing: true, timeControlStatus: "playing" });

    player.setActiveForLockScreen(false);
    expect(mediaSession.metadata).toBeNull();
    expect(mediaSession.playbackState).toBe("none");
    expect(handlers.get("play")).toBeNull();
    expect(handlers.get("pause")).toBeNull();
  } finally {
    player.release();
    restore();
  }
});

it("transfers Media Session ownership and prevents a stale player from clearing the new owner", () => {
  const { mediaSession, handlers, restore } = stubBrowserMediaSession();
  const firstMedia = audio();
  const secondMedia = audio();
  const first = new AudioPlayer("/first.mp3", () => firstMedia);
  const second = new AudioPlayer("/second.mp3", () => secondMedia);
  try {
    first.setActiveForLockScreen(true, { title: "First", artist: "One" });
    first.play();
    expect(mediaSession.metadata).toMatchObject({ title: "First", artist: "One" });
    expect(mediaSession.playbackState).toBe("playing");

    second.setActiveForLockScreen(true, { title: "Second", artist: "Two" });
    second.play();
    expect(mediaSession.metadata).toMatchObject({ title: "Second", artist: "Two" });
    expect(mediaSession.playbackState).toBe("playing");

    // Stale player pausing, failing, clearing, or releasing must not affect the new owner.
    first.pause();
    first.setActiveForLockScreen(false);
    first.clearLockScreenControls();
    first.release();
    expect(mediaSession.metadata).toMatchObject({ title: "Second", artist: "Two" });
    expect(mediaSession.playbackState).toBe("playing");

    handlers.get("pause")?.({ action: "pause" });
    expect(second.playing).toBe(false);
    expect(mediaSession.playbackState).toBe("paused");

    second.release();
    expect(mediaSession.metadata).toBeNull();
    expect(mediaSession.playbackState).toBe("none");
    expect(handlers.get("play")).toBeNull();
    expect(handlers.get("pause")).toBeNull();
  } finally {
    first.release();
    second.release();
    restore();
  }
});

it("clears Media Session on error, ignores failed/disposed activation, and replays after end", () => {
  const { mediaSession, handlers, restore } = stubBrowserMediaSession();
  const media = audio();
  const player = new AudioPlayer("/speech.mp3", () => media);
  try {
    player.setActiveForLockScreen(true, { title: "B3Code", artist: "Read aloud" });
    player.play();
    expect(mediaSession.playbackState).toBe("playing");

    media.currentTime = 12;
    media.pause();
    Object.defineProperty(media, "ended", { value: true, configurable: true });
    media.dispatchEvent(new Event("ended"));
    expect(mediaSession.playbackState).toBe("paused");

    Object.defineProperty(media, "ended", { value: false, configurable: true });
    handlers.get("play")?.({ action: "play" });
    expect(media.currentTime).toBe(0);
    expect(player.playing).toBe(true);
    expect(mediaSession.playbackState).toBe("playing");

    media.dispatchEvent(new Event("error"));
    expect(mediaSession.metadata).toBeNull();
    expect(mediaSession.playbackState).toBe("none");
    expect(handlers.get("play")).toBeNull();
    expect(handlers.get("pause")).toBeNull();

    // A failed or disposed player must not reclaim Media Session.
    player.setActiveForLockScreen(true, { title: "Stale" });
    expect(mediaSession.metadata).toBeNull();
    expect(mediaSession.playbackState).toBe("none");

    player.release();
    player.setActiveForLockScreen(true, { title: "Disposed" });
    expect(mediaSession.metadata).toBeNull();
  } finally {
    player.release();
    restore();
  }
});

it("handles browsers without Media Session without throwing", () => {
  const previousDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
  Object.defineProperty(navigator, "mediaSession", { configurable: true, value: undefined });
  const media = audio();
  const player = new AudioPlayer("/speech.mp3", () => media);
  try {
    expect(() => {
      player.setActiveForLockScreen(true, { title: "B3Code", artist: "Read aloud" });
      player.play();
      player.pause();
      player.clearLockScreenControls();
      player.setActiveForLockScreen(false);
    }).not.toThrow();
  } finally {
    player.release();
    if (previousDescriptor) Object.defineProperty(navigator, "mediaSession", previousDescriptor);
    else Reflect.deleteProperty(navigator, "mediaSession");
  }
});
