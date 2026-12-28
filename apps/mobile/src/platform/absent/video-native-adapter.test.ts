import { registerWebModule } from "@bake-native/core";
import { loadVideoThumbnail } from "../../lib/videoThumbnails";
import { describe, expect, it, vi } from "vite-plus/test";
import type {
  VideoPlaybackOptions,
  VideoPlayer as NativeVideoPlayerModule,
  VideoPlayerEvent,
  VideoThumbnailResult,
} from "../../../native/video-player/VideoPlayer.native";
import { videoSurface } from "../video-surface";
import { NotInThisVersionError } from "./errors";
import { createNativeVideoAdapter, normalizeNativeVideoSource } from "./video-native-adapter";

class FakeNativeVideoPlayer implements NativeVideoPlayerModule {
  private nextId = 1;
  readonly created: number[] = [];
  readonly loads: Array<{ readonly playerId: number; readonly uri: string }> = [];
  readonly clears: number[] = [];
  readonly plays: number[] = [];
  readonly pauses: number[] = [];
  readonly seeks: Array<{ readonly playerId: number; readonly seconds: number }> = [];
  readonly configs: Array<{ readonly playerId: number; readonly options: VideoPlaybackOptions }> =
    [];
  readonly releases: number[] = [];
  readonly thumbnails: Array<{
    readonly uri: string;
    readonly timeSec: number;
    readonly maxEdge: number;
  }> = [];

  loadImpl: ((playerId: number, uri: string) => Promise<void>) | null = null;
  thumbnailImpl:
    | ((uri: string, timeSec: number, maxEdge: number) => Promise<VideoThumbnailResult>)
    | null = null;

  private readonly eventListeners = new Set<(event: VideoPlayerEvent) => void>();

  get eventListenerCount(): number {
    return this.eventListeners.size;
  }

  create(): number {
    const id = this.nextId++;
    this.created.push(id);
    return id;
  }

  async load(playerId: number, uri: string): Promise<void> {
    this.loads.push({ playerId, uri });
    if (this.loadImpl) {
      await this.loadImpl(playerId, uri);
    }
  }

  clear(playerId: number): void {
    this.clears.push(playerId);
  }

  play(playerId: number): void {
    this.plays.push(playerId);
  }

  pause(playerId: number): void {
    this.pauses.push(playerId);
  }

  seek(playerId: number, seconds: number): void {
    this.seeks.push({ playerId, seconds });
  }

  configure(playerId: number, options: VideoPlaybackOptions): void {
    this.configs.push({ playerId, options });
  }

  release(playerId: number): void {
    this.releases.push(playerId);
  }

  async thumbnail(uri: string, timeSec: number, maxEdge: number): Promise<VideoThumbnailResult> {
    this.thumbnails.push({ uri, timeSec, maxEdge });
    if (this.thumbnailImpl) {
      return this.thumbnailImpl(uri, timeSec, maxEdge);
    }
    return { uri: "file:///cache/video-thumbnails/frame.jpg", width: 480, height: 270 };
  }

  onEvent(listener: (event: VideoPlayerEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  emit(event: VideoPlayerEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }
}

describe("normalizeNativeVideoSource", () => {
  it("accepts http, https, file, and content URIs and rejects blank or unsafe schemes", () => {
    expect(normalizeNativeVideoSource(null)).toBeNull();
    expect(normalizeNativeVideoSource("  https://media.test/a.mp4  ")).toBe(
      "https://media.test/a.mp4",
    );
    expect(normalizeNativeVideoSource({ uri: "content://media/external/video/9" })).toBe(
      "content://media/external/video/9",
    );
    expect(normalizeNativeVideoSource({ uri: "file:///cache/clip.mov" })).toBe(
      "file:///cache/clip.mov",
    );
    expect(() => normalizeNativeVideoSource({ uri: "   " })).toThrow("empty");
    expect(() => normalizeNativeVideoSource("javascript:alert(1)")).toThrow("scheme");
    expect(() => normalizeNativeVideoSource("data:video/mp4;base64,AAAA")).toThrow("scheme");
  });
});

describe("NativeVideoPlayer adapter", () => {
  it("demultiplexes events per playerId and satisfies MediaVideoPlayer and videoThumbnails contracts", async () => {
    const native = new FakeNativeVideoPlayer();
    const adapter = createNativeVideoAdapter(() => native);

    const first = adapter.createPlayer(null);
    const second = adapter.createPlayer(null);
    expect(native.eventListenerCount).toBe(1);

    const firstStatuses: string[] = [];
    const firstPlaying: boolean[] = [];
    const firstRequested: boolean[] = [];
    const firstSources: unknown[] = [];
    let firstEnded = 0;
    const secondStatuses: string[] = [];

    first.addListener("statusChange", (e) => firstStatuses.push(e.status));
    first.addListener("playingChange", (e) => firstPlaying.push(e.isPlaying));
    first.addListener("playbackRequestedChange", (e) => firstRequested.push(e.isPlaybackRequested));
    first.addListener("sourceChange", (e) => firstSources.push(e.source));
    first.addListener("playToEnd", () => {
      firstEnded += 1;
    });
    second.addListener("statusChange", (e) => secondStatuses.push(e.status));

    const source = { uri: "https://media.test/clip.mp4", contentType: "progressive" as const };
    await first.replaceAsync(source);
    expect(native.loads).toEqual([{ playerId: first.id, uri: source.uri }]);
    expect(firstStatuses).toEqual(["loading"]);
    expect(firstSources).toEqual([source]);
    expect(secondStatuses).toEqual([]);

    native.emit({
      playerId: first.id,
      kind: "status",
      status: "readyToPlay",
      duration: 18.5,
      currentTime: 0,
    });
    expect(first.status).toBe("readyToPlay");
    expect(first.duration).toBe(18.5);
    expect(second.status).toBe("idle");

    first.play();
    expect(native.plays).toEqual([first.id]);
    native.emit({ playerId: first.id, kind: "playing", active: true, currentTime: 1.25 });
    expect(first.playing).toBe(true);
    expect(first.currentTime).toBe(1.25);
    expect(firstPlaying).toEqual([true]);
    expect(firstRequested).toEqual([true]);

    first.currentTime = 42;
    expect(native.seeks).toEqual([{ playerId: first.id, seconds: 18.5 }]);

    native.emit({ playerId: first.id, kind: "ended", currentTime: 18.5, duration: 18.5 });
    expect(first.playing).toBe(false);
    expect(firstEnded).toBe(1);
    expect(firstRequested).toEqual([true, false]);

    const thumbs = await first.generateThumbnailsAsync([0, 3.5], { maxWidth: 480, maxHeight: 360 });
    expect(native.thumbnails).toEqual([
      { uri: source.uri, timeSec: 0, maxEdge: 360 },
      { uri: source.uri, timeSec: 3.5, maxEdge: 360 },
    ]);
    expect(thumbs).toEqual([
      { uri: "file:///cache/video-thumbnails/frame.jpg", width: 480, height: 270 },
      { uri: "file:///cache/video-thumbnails/frame.jpg", width: 480, height: 270 },
    ]);

    first.release();
    first.release();
    expect(native.releases).toEqual([first.id]);
    expect(native.eventListenerCount).toBe(1);

    // Late events for a released player are ignored.
    native.emit({ playerId: first.id, kind: "status", status: "error" });
    expect(firstStatuses).toEqual(["loading", "readyToPlay"]);

    second.release();
    expect(native.eventListenerCount).toBe(0);
  });

  it("cancels stale replaceAsync results and rejects unavailable native module cleanly", async () => {
    const native = new FakeNativeVideoPlayer();
    const firstDeferred = Promise.withResolvers<void>();
    native.loadImpl = async (_id, uri) => {
      if (uri.endsWith("slow.mp4")) {
        await firstDeferred.promise;
      }
    };
    const adapter = createNativeVideoAdapter(() => native);
    const player = adapter.createPlayer(null);
    const sources: unknown[] = [];
    player.addListener("sourceChange", (e) => sources.push(e.source));

    const stale = player.replaceAsync("https://media.test/slow.mp4");
    const newer = player.replaceAsync("https://media.test/fast.mp4");
    await newer;
    native.emit({ playerId: player.id, kind: "source", uri: "https://media.test/slow.mp4" });
    firstDeferred.resolve();
    await stale;

    expect(sources).toEqual(["https://media.test/fast.mp4"]);
    player.release();

    const missing = createNativeVideoAdapter(() => null).createPlayer(null);
    await expect(missing.replaceAsync("https://media.test/a.mp4")).rejects.toBeInstanceOf(
      NotInThisVersionError,
    );
    expect(missing.status).toBe("error");
  });

  it("syncs playback options and clamps volume", () => {
    const native = new FakeNativeVideoPlayer();
    const adapter = createNativeVideoAdapter(() => native);
    const player = adapter.createPlayer(null);

    player.muted = true;
    player.loop = true;
    player.volume = 2.5;
    player.playbackRate = 1.5;
    player.preservesPitch = false;

    expect(player.volume).toBe(1);
    expect(native.configs).toEqual([
      { playerId: player.id, options: { muted: true } },
      { playerId: player.id, options: { looping: true } },
      { playerId: player.id, options: { volume: 1 } },
      { playerId: player.id, options: { playbackRate: 1.5 } },
      { playerId: player.id, options: { preservesPitch: false } },
    ]);
    player.release();
  });

  it("emits sourceChange once when native also sends a source event during load", async () => {
    const native = new FakeNativeVideoPlayer();
    native.loadImpl = async (playerId, uri) => {
      native.emit({ playerId, kind: "source", uri });
    };
    const adapter = createNativeVideoAdapter(() => native);
    const player = adapter.createPlayer(null);
    const sources: unknown[] = [];
    player.addListener("sourceChange", (e) => sources.push(e.source));

    const src = { uri: "https://media.test/once.mp4", contentType: "progressive" as const };
    await player.replaceAsync(src);
    expect(sources).toEqual([src]);
    player.release();
  });

  it("stops previous native playback when replaced with an invalid URI", async () => {
    const native = new FakeNativeVideoPlayer();
    const adapter = createNativeVideoAdapter(() => native);
    const player = adapter.createPlayer(null);
    await player.replaceAsync("https://media.test/playing.mp4");
    player.play();

    await expect(player.replaceAsync({ uri: "javascript:alert(1)" })).rejects.toThrow("scheme");
    expect(native.clears).toEqual([player.id]);
    expect(player.status).toBe("error");
    expect(player.playing).toBe(false);
    player.release();
  });

  it("defers native handle allocation for lazy players until ensureHandle so discarded StrictMode inits do not leak", () => {
    const native = new FakeNativeVideoPlayer();
    const adapter = createNativeVideoAdapter(() => native);

    // Discarded StrictMode initializer: creates JS wrapper and runs setup, never allocates native handle.
    const discarded = adapter.createPlayer(null, { lazy: true });
    discarded.muted = true;
    discarded.loop = true;
    expect(native.created).toEqual([]);
    expect(native.eventListenerCount).toBe(0);

    // Committed player allocates once on mount and flushes queued options.
    const kept = adapter.createPlayer(null, { lazy: true });
    kept.muted = true;
    kept.loop = true;
    const allocatedId = kept.ensureHandle();
    expect(allocatedId).toBe(1);
    expect(native.created).toEqual([1]);
    expect(native.eventListenerCount).toBe(1);
    expect(native.configs).toEqual([
      {
        playerId: 1,
        options: { muted: true, looping: true, volume: 1, playbackRate: 1, preservesPitch: true },
      },
    ]);

    kept.release();
    expect(native.releases).toEqual([1]);
    expect(native.eventListenerCount).toBe(0);
  });
});

describe("videoSurface custom view spec", () => {
  it("serializes payload defaults and filters controlAction events", () => {
    expect(videoSurface.serializePayload?.({ playerId: 7 })).toEqual({
      playerId: 7,
      contentFit: "contain",
      nativeControls: true,
      fullscreenEnabled: true,
    });

    const onControlAction = vi.fn();
    const fire = (detail: Record<string, unknown>) =>
      videoSurface.onEvent?.(
        {
          type: "controlAction",
          detail,
          nativeEvent: { type: "controlAction", payload: JSON.stringify(detail) },
        },
        { playerId: 7, onControlAction },
      );

    fire({ action: "seek", positionSec: 12.5 });
    fire({ action: "fullscreenEnter" });
    fire({ action: "unknown" });

    expect(onControlAction).toHaveBeenNthCalledWith(1, { action: "seek", positionSec: 12.5 });
    expect(onControlAction).toHaveBeenNthCalledWith(2, { action: "fullscreenEnter" });
    expect(onControlAction).toHaveBeenCalledTimes(2);
  });
});

it("uses the native frame decoder without opening a second playback stream", async () => {
  const host = new FakeNativeVideoPlayer();
  registerWebModule("VideoPlayer", host);
  const uri = "https://media.test/poster.mp4";
  const dispose = vi.fn();
  const read = () =>
    loadVideoThumbnail("poster", async () => ({ uri, dispose }), new AbortController().signal);
  const result = await read();
  expect(result).toEqual({
    uri: "file:///cache/video-thumbnails/frame.jpg",
    width: 480,
    height: 270,
  });
  expect(await read()).toBe(result);
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(host.thumbnails).toEqual([{ uri, timeSec: 0, maxEdge: 480 }]);
  expect(host.created).toEqual([]);
  expect(host.loads).toEqual([]);
  expect(host.eventListenerCount).toBe(0);
});
