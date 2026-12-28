import { registerWebModule } from "@bake-native/core";
import { expect, it, vi } from "vite-plus/test";
import type {
  AttachmentAudio,
  PlaybackUpdate,
  RemotePlaybackCommand,
} from "../../native/attachment-audio/AttachmentAudio.native";
import { AudioPlayer } from "./native-audio-player";

function playback() {
  const listeners = new Set<(event: PlaybackUpdate) => void>();
  const remotes = new Set<(command: RemotePlaybackCommand) => void>();
  const sources: number[] = [];
  const host = {
    load: vi.fn(() => {
      const id = sources.length + 1;
      sources.push(id);
      return id;
    }),
    play: vi.fn(),
    pause: vi.fn(),
    rate: vi.fn(),
    lockScreen: vi.fn(),
    onRemote(listener: (command: RemotePlaybackCommand) => void) {
      remotes.add(listener);
      return () => {
        remotes.delete(listener);
      };
    },
    dispose: vi.fn(),
    seek: vi.fn(),
    onStatus(listener: (event: PlaybackUpdate) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } satisfies AttachmentAudio;
  const send = (sourceId: number, fields: Partial<PlaybackUpdate> = {}) => {
    for (const listener of listeners)
      listener({
        sourceId,
        revision: Math.max(
          0,
          ...[...host.play.mock.calls, ...host.pause.mock.calls, ...host.seek.mock.calls]
            .filter((args) => args[0] === sourceId)
            .map((args) => Number(args.at(-1))),
        ),
        playing: false,
        prepared: true,
        buffering: false,
        finished: false,
        failed: false,
        interrupted: false,
        position: 0,
        duration: 10,
        completedSeek: 0,
        ...fields,
      });
  };
  return { host, sources, send, listeners, remotes };
}

it("does not open an inline attachment until resolved and ignores a prior revision at the same URL", () => {
  const { host, sources, send, listeners } = playback();
  const player = new AudioPlayer(host, null);
  const listener = vi.fn();
  player.addListener("playbackStatusUpdate", listener);
  expect(host.load).not.toHaveBeenCalled();
  player.setPlaybackRate(1.5);
  player.replace({ uri: "file:///preview.wav" });
  player.play();
  const first = sources[0]!;
  expect(host.play).toHaveBeenCalledWith(first, 1.5, 1);
  send(first, { playing: true });
  player.replace("file:///preview.wav");
  const second = sources[1]!;
  expect(second).not.toBe(first);
  expect(host.dispose).toHaveBeenCalledWith(first);
  expect(host.play).toHaveBeenLastCalledWith(second, 1.5, 1);
  listener.mockClear();
  send(first, { failed: true });
  expect(listener).not.toHaveBeenCalled();
  send(second, { playing: true, position: 3 });
  expect(player.currentTime).toBe(3);
  expect(player.playing).toBe(true);
  player.release();
  player.release();
  expect(host.dispose).toHaveBeenCalledTimes(2);
  expect(listeners.size).toBe(0);
});

it("delivers progress only to the player that owns the source and respects focus loss", () => {
  const { host, sources, send, listeners } = playback();
  const a = new AudioPlayer(host, "one");
  const b = new AudioPlayer(host, "two");
  a.play();
  b.addListener("playbackStatusUpdate", () => {});
  send(sources[0]!, { playing: true, buffering: true });
  expect(a.currentStatus.isBuffering).toBe(true);
  expect(b.isLoaded).toBe(false);
  send(sources[0]!, { playing: true });
  expect(a.playing).toBe(true);
  send(sources[0]!, { interrupted: true });
  expect(a.currentStatus.timeControlStatus).toBe("paused");
  a.release();
  expect(listeners.size).toBe(1);
  send(sources[1]!, { duration: 6 });
  expect(b.duration).toBe(6);
  b.release();
});

it("resolves coalesced seeks after native acknowledgement and cancels an abandoned seek", async () => {
  const { host, sources, send } = playback();
  const player = new AudioPlayer(host, "one");
  const complete = vi.fn();
  const a = player.seekTo(-1).then(complete);
  const b = player.seekTo(8).then(complete);
  const id = sources[0]!;
  expect(host.seek).toHaveBeenNthCalledWith(1, id, 0, 1);
  send(id, { position: 1 });
  await Promise.resolve();
  expect(complete).not.toHaveBeenCalled();
  send(id, { position: 8, completedSeek: 2 });
  await Promise.all([a, b]);
  expect(complete).toHaveBeenCalledTimes(2);
  const old = player.seekTo(4);
  player.replace("two");
  await expect(old).rejects.toThrow("interrupted");
  player.release();
});

it("publishes one terminal failure until retry and never plays on release", async () => {
  const { host, sources, send } = playback();
  const player = new AudioPlayer(host, "one");
  const events = vi.fn();
  player.addListener("playbackStatusUpdate", events);
  const seek = player.seekTo(2);
  send(sources[0]!, { failed: true });
  await expect(seek).rejects.toThrow();
  send(sources[0]!, { finished: true });
  expect(events).toHaveBeenCalledOnce();
  expect(player.currentStatus.error).toBeTruthy();
  player.replace("two");
  player.play();
  expect(host.play).toHaveBeenCalledOnce();
  player.release();
  player.play();
  expect(host.play).toHaveBeenCalledOnce();
});

it("does not let an older end or focus callback stop a new play or cancel a newer seek", async () => {
  const { host, sources, send } = playback();
  const player = new AudioPlayer(host, "one");
  player.play();
  const id = sources[0]!;
  send(id, { playing: true });
  player.pause();
  player.play();
  send(id, { interrupted: true, revision: 1 });
  send(id, { playing: true });
  expect(player.playing).toBe(true);
  const seek = player.seekTo(2);
  send(id, { finished: true, revision: 3 });
  send(id, { playing: true, completedSeek: 4, position: 2 });
  await seek;
  expect(player.playing).toBe(true);
  send(id, { finished: true });
  send(id, { playing: false });
  expect(player.currentStatus.didJustFinish).toBe(true);
  player.release();
});

it("shares the BakeNative event source until the last native player releases it", async () => {
  const { host, listeners, sources, send } = playback();
  registerWebModule("AttachmentAudio", host);
  const { createAudioPlayer } = await import("./audio-output.android");
  const ios = await import("./audio-output.ios");
  const mac = await import("./audio-output.macos");
  const windows = await import("./audio-output.windows");
  const desktop = windows.createAudioPlayer("file:///four.wav");
  const android = createAudioPlayer("file:///speech.wav");
  const a = ios.createAudioPlayer("file:///one.wav");
  const b = mac.createAudioPlayer("file:///two.wav");
  try {
    android.play();
    a.play();
    b.play();
    desktop.play();
    expect(listeners.size).toBe(1);
    send(sources[2]!, { playing: true, position: 2 });
    expect(android.playing).toBe(false);
    android.release();
    expect(a.playing).toBe(false);
    expect(b.playing).toBe(true);
    a.release();
    expect(listeners.size).toBe(1);
    send(sources[2]!, { playing: true, position: 3 });
    expect(b.currentTime).toBe(3);
    b.release();
    expect(listeners.size).toBe(1);
    expect(desktop.playing).toBe(false);
    send(sources[3]!, { playing: true, position: 4 });
    expect(desktop.currentTime).toBe(4);
  } finally {
    android.release();
    a.release();
    b.release();
    desktop.release();
  }
  expect(listeners.size).toBe(0);
});

it("only lets the current lock screen owner control the current source", () => {
  const { host, remotes, send } = playback();
  const a = new AudioPlayer(host, "one");
  const b = new AudioPlayer(host, "two");
  a.play();
  expect(remotes.size).toBe(0);
  a.setActiveForLockScreen(true, { title: "Speech", artist: "Reader" });
  expect(host.lockScreen).toHaveBeenCalledWith(1, true, { title: "Speech", artist: "Reader" });
  const stale = [...remotes][0]!;
  stale({ sourceId: 1, playing: false });
  expect(host.pause).toHaveBeenCalledWith(1, 2);
  stale({ sourceId: 1, playing: true });
  expect(host.play).toHaveBeenLastCalledWith(1, 1, 3);
  b.play();
  b.setActiveForLockScreen(true);
  a.release();
  stale({ sourceId: 1, playing: false });
  expect(host.pause).toHaveBeenCalledTimes(1);
  expect(remotes.size).toBe(1);
  const current = [...remotes][0]!;
  current({ sourceId: 1, playing: false });
  expect(host.pause).toHaveBeenCalledTimes(1);
  current({ sourceId: 2, playing: false });
  expect(host.pause).toHaveBeenLastCalledWith(2, 2);
  send(2, { failed: true });
  expect(remotes.size).toBe(0);
  expect(host.lockScreen).toHaveBeenLastCalledWith(2, false, { title: "", artist: "" });
  b.release();
});

it("rejects queued commands after revocation, replacement or release", () => {
  const { host, remotes } = playback();
  const a = new AudioPlayer(host, "one");
  a.setActiveForLockScreen(true);
  const stale = [...remotes][0]!;
  a.clearLockScreenControls();
  a.setActiveForLockScreen(true);
  stale({ sourceId: 1, playing: true });
  a.replace("two");
  expect(remotes.size).toBe(0);
  a.release();
  a.setActiveForLockScreen(true);
  expect(remotes.size).toBe(0);
  expect(host.play).not.toHaveBeenCalled();
});
