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
