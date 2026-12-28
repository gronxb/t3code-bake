import { describe, expect, it, vi } from "vite-plus/test";
import {
  WebVideoPlayer,
  clampSeekTime,
  fitThumbnailSize,
  type WebCanvasLike,
  type WebVideoElementLike,
  type WebVideoHost,
} from "./video-web-player";

class FakeVideoElement implements WebVideoElementLike {
  src = "";
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  ended = false;
  readyState = 0;
  videoWidth = 0;
  videoHeight = 0;
  error: { readonly code?: number; readonly message?: string } | null = null;
  muted = false;
  loop = false;
  volume = 1;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  preservesPitch = true;
  playsInline = false;
  preload = "metadata";

  loadCalls = 0;
  pauseCalls = 0;
  playImpl: (() => Promise<void> | undefined) | null = null;

  private readonly listeners = new Map<string, Set<EventListener>>();

  play(): Promise<void> | undefined {
    if (this.playImpl) return this.playImpl();
    this.paused = false;
    this.ended = false;
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
  }

  load(): void {
    this.loadCalls += 1;
  }

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    const event = { type } as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeCanvas implements WebCanvasLike {
  width = 0;
  height = 0;
  readonly draws: Array<{ readonly width: number; readonly height: number }> = [];
  toDataURLImpl: () => string = () => "data:image/jpeg;base64,ZmFrZQ==";

  getContext(contextId: "2d") {
    if (contextId !== "2d") return null;
    return {
      drawImage: (_image: unknown, _dx: number, _dy: number, w: number, h: number) => {
        this.draws.push({ width: w, height: h });
      },
    };
  }

  toDataURL(): string {
    return this.toDataURLImpl();
  }
}

function createFakeHost(options?: {
  readonly onVideoCreated?: (video: FakeVideoElement) => void;
  readonly canvas?: FakeCanvas | null;
  readonly resolveFileUri?: WebVideoHost["resolveFileUri"];
}) {
  const videos: Array<FakeVideoElement> = [];
  const canvas = options?.canvas === undefined ? new FakeCanvas() : options.canvas;
  const host: WebVideoHost = {
    createVideo() {
      const el = new FakeVideoElement();
      videos.push(el);
      options?.onVideoCreated?.(el);
      return el;
    },
    createCanvas() {
      return canvas;
    },
    ...(options?.resolveFileUri ? { resolveFileUri: options.resolveFileUri } : {}),
  };
  return { host, videos, canvas };
}

describe("video-web-player helpers", () => {
  it("aspect-fits thumbnail dimensions without upscaling", () => {
    expect(fitThumbnailSize(1920, 1080, 480, 480)).toEqual({ width: 480, height: 270 });
    expect(fitThumbnailSize(320, 240, 480, 480)).toEqual({ width: 320, height: 240 });
    expect(fitThumbnailSize(1080, 1920, 480, 480)).toEqual({ width: 270, height: 480 });
    expect(fitThumbnailSize(0, 1080, 480, 480)).toBeNull();
  });

  it("clamps seek targets safely", () => {
    expect(clampSeekTime(-5, 10)).toBe(0);
    expect(clampSeekTime(15, 10)).toBe(10);
    expect(clampSeekTime(Number.NaN, 10)).toBe(0);
    expect(clampSeekTime(4, Number.NaN)).toBe(4);
  });
});

describe("WebVideoPlayer lifecycle and events", () => {
  it("tracks status, playing, playbackRequested, and playToEnd transitions on a real element", async () => {
    const { host } = createFakeHost();
    const el = new FakeVideoElement();
    const player = new WebVideoPlayer(null, host);
    player.attachVideoElement(el);

    const statuses: string[] = [];
    const playing: boolean[] = [];
    const requested: boolean[] = [];
    const sources: Array<unknown> = [];
    let endedCount = 0;

    player.addListener("statusChange", (e) => statuses.push(e.status));
    player.addListener("playingChange", (e) => playing.push(e.isPlaying));
    player.addListener("playbackRequestedChange", (e) => requested.push(e.isPlaybackRequested));
    player.addListener("sourceChange", (e) => sources.push(e.source));
    player.addListener("playToEnd", () => {
      endedCount += 1;
    });

    expect(player.status).toBe("idle");
    await player.replaceAsync({ uri: "https://media.test/clip.mp4", contentType: "progressive" });
    expect(el.src).toBe("https://media.test/clip.mp4");
    expect(statuses).toEqual(["loading"]);
    expect(sources).toEqual([{ uri: "https://media.test/clip.mp4", contentType: "progressive" }]);

    el.duration = 14.5;
    el.readyState = 4;
    el.dispatch("loadedmetadata");
    expect(player.status).toBe("readyToPlay");
    expect(player.duration).toBe(14.5);

    player.play();
    await Promise.resolve();
    el.dispatch("playing");
    expect(player.playing).toBe(true);
    expect(requested).toEqual([true]);
    expect(playing).toEqual([true]);

    el.dispatch("waiting");
    expect(player.playing).toBe(false);
    el.dispatch("playing");
    expect(player.playing).toBe(true);

    el.paused = true;
    el.ended = true;
    el.dispatch("ended");
    expect(player.playing).toBe(false);
    expect(endedCount).toBe(1);
    expect(requested).toEqual([true, false]);

    await player.replaceAsync(null);
    expect(player.status).toBe("idle");
    expect(el.src).toBe("");

    player.release();
    expect(el.listenerCount("playing")).toBe(0);
    // Events after release must not fire.
    el.dispatch("error");
    expect(statuses).toEqual(["loading", "readyToPlay", "idle"]);
  });

  it("treats browser NotAllowedError autoplay blocks as non-fatal and ignores stale play rejections", async () => {
    const { host } = createFakeHost();
    const el = new FakeVideoElement();
    const player = new WebVideoPlayer(null, host);
    player.attachVideoElement(el);

    await player.replaceAsync("https://media.test/clip.mp4");
    el.readyState = 4;
    el.dispatch("canplay");

    const autoplayError = Object.assign(new Error("autoplay blocked"), { name: "NotAllowedError" });
    el.playImpl = () => Promise.reject(autoplayError);
    player.play();
    await Promise.resolve();
    await Promise.resolve();
    // Autoplay refusal leaves status readyToPlay so native controls remain usable.
    expect(player.status).toBe("readyToPlay");
    expect(player.playing).toBe(false);

    // Pause cancelling a pending play must not flip status to error.
    let rejectPending!: (error: Error) => void;
    el.playImpl = () =>
      new Promise<void>((_resolve, reject) => {
        rejectPending = reject;
      });
    player.play();
    player.pause();
    rejectPending(new Error("interrupted by pause"));
    await Promise.resolve();
    await Promise.resolve();
    expect(player.status).toBe("readyToPlay");
  });

  it("stops the previous video while opening a file that fails to load", async () => {
    const { host } = createFakeHost({
      resolveFileUri: async () => {
        throw new Error("missing file");
      },
    });
    const el = new FakeVideoElement();
    const player = new WebVideoPlayer(null, host);
    player.attachVideoElement(el);
    await player.replaceAsync("https://media.test/demo.mp4");
    player.play();
    expect(el.paused).toBe(false);
    const pending = player.replaceAsync("file:///documents/missing.mp4");
    const stopped = el.paused && !el.src;
    await expect(pending).rejects.toThrow("missing file");
    expect(stopped).toBe(true);
    expect(el.src).toBe("");
    expect(player.status).toBe("error");
    player.release();
  });

  it("resolves virtual file:// URIs via object URLs, revokes on replace/release, and cancels stale loads", async () => {
    const firstDeferred = Promise.withResolvers<{ url: string; revoke: () => void }>();
    const revokes: string[] = [];
    const { host } = createFakeHost({
      resolveFileUri: async (uri) => {
        if (uri.endsWith("slow.mp4")) return firstDeferred.promise;
        return {
          url: `blob:https://app.test/${uri.split("/").pop()}`,
          revoke: () => revokes.push(uri),
        };
      },
    });
    const el = new FakeVideoElement();
    const player = new WebVideoPlayer(null, host);
    player.attachVideoElement(el);

    const staleReplace = player.replaceAsync("file:///documents/slow.mp4");
    const newerReplace = player.replaceAsync("file:///documents/fast.mp4");
    await newerReplace;
    expect(el.src).toBe("blob:https://app.test/fast.mp4");

    // Late resolution for slow.mp4 must immediately revoke its object URL and not overwrite fast.mp4.
    firstDeferred.resolve({
      url: "blob:https://app.test/slow.mp4",
      revoke: () => revokes.push("slow.mp4"),
    });
    await staleReplace;
    expect(el.src).toBe("blob:https://app.test/fast.mp4");
    expect(revokes).toEqual(["slow.mp4"]);

    player.release();
    expect(revokes).toEqual(["slow.mp4", "file:///documents/fast.mp4"]);
  });

  it("syncs muted, loop, volume, playbackRate, preservesPitch, and clamped currentTime across attach", async () => {
    const { host } = createFakeHost();
    const player = new WebVideoPlayer(null, host);
    player.muted = true;
    player.loop = true;
    player.volume = 1.5;
    player.playbackRate = 1.5;
    player.preservesPitch = false;
    player.currentTime = 4;

    const el = new FakeVideoElement();
    el.duration = 10;
    player.attachVideoElement(el);

    expect(el.muted).toBe(true);
    expect(el.loop).toBe(true);
    expect(el.volume).toBe(1);
    expect(el.playbackRate).toBe(1.5);
    expect(el.defaultPlaybackRate).toBe(1.5);
    expect(el.preservesPitch).toBe(false);
    // Early loadstart / durationchange events with currentTime === 0 must not wipe pending seek.
    el.dispatch("loadstart");
    el.dispatch("durationchange");
    expect(player.currentTime).toBe(4);
    el.dispatch("loadedmetadata");
    expect(el.currentTime).toBe(4);

    player.currentTime = 99;
    expect(el.currentTime).toBe(10);
    player.release();
  });

  it("extracts aspect-fitted canvas thumbnails and falls back to dimensions when canvas is tainted", async () => {
    const canvas = new FakeCanvas();
    const { host, videos } = createFakeHost({
      canvas,
      onVideoCreated: (el) => {
        const origLoad = el.load.bind(el);
        el.load = () => {
          origLoad();
          queueMicrotask(() => {
            el.videoWidth = 1920;
            el.videoHeight = 1080;
            el.duration = 8;
            el.readyState = 2;
            el.dispatch("loadeddata");
          });
        };
      },
    });
    const player = new WebVideoPlayer(null, host);
    await player.replaceAsync("https://media.test/demo.mp4");

    const frames = await player.generateThumbnailsAsync([0], { maxWidth: 480, maxHeight: 480 });
    expect(frames).toEqual([{ uri: "data:image/jpeg;base64,ZmFrZQ==", width: 480, height: 270 }]);
    expect(canvas.draws).toEqual([{ width: 480, height: 270 }]);
    // Temporary extractor cleaned up its src after finishing.
    expect(videos[0]?.src).toBe("");

    // Tainted cross-origin canvas still returns real oriented dimensions without throwing.
    canvas.toDataURLImpl = () => {
      throw Object.assign(new Error("tainted"), { name: "SecurityError" });
    };
    const tainted = await player.generateThumbnailsAsync([0], { maxWidth: 480, maxHeight: 480 });
    expect(tainted).toEqual([{ width: 480, height: 270 }]);

    player.release();
  });

  it("waits for the new frame before drawing a thumbnail after a seek", async () => {
    const canvas = new FakeCanvas();
    const { host, videos } = createFakeHost({
      canvas,
      onVideoCreated: (el) => {
        el.duration = 8;
        el.readyState = 2;
        el.videoWidth = 128;
        el.videoHeight = 72;
      },
    });
    const player = new WebVideoPlayer(null, host);
    await player.replaceAsync("https://media.test/demo.mp4");
    const pending = player.generateThumbnailsAsync([0, 1]);
    await Promise.resolve();
    await Promise.resolve();
    expect(videos[0]?.currentTime).toBe(1);
    expect(canvas.draws).toHaveLength(1);
    videos[0]?.dispatch("seeked");
    expect(await pending).toHaveLength(2);
    expect(canvas.draws).toHaveLength(2);
    player.release();
  });

  it("cancels in-flight thumbnail extraction when player is released", async () => {
    const { host } = createFakeHost();
    const player = new WebVideoPlayer(null, host);
    await player.replaceAsync("https://media.test/hanging.mp4");

    const pending = player.generateThumbnailsAsync([0], { maxWidth: 480, maxHeight: 480 });
    await Promise.resolve();
    player.release();
    await expect(pending).rejects.toThrow("cancelled");
  });

  it("rejects empty URIs and marks status as error", async () => {
    const { host } = createFakeHost();
    const player = new WebVideoPlayer(null, host);
    const spy = vi.fn();
    player.addListener("statusChange", spy);

    await expect(player.replaceAsync({ uri: "   " })).rejects.toThrow("empty");
    expect(player.status).toBe("error");
    expect(spy).toHaveBeenCalledWith({ status: "error" });
    player.release();
  });
});
