import { expect, it, vi } from "vite-plus/test";

import { createWebMediaSessionController, type WebMediaSessionHost } from "./media-session.web";

function fakeMediaSession() {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  const session: WebMediaSessionHost = {
    metadata: null,
    playbackState: "none",
    setActionHandler: vi.fn((action, handler) => {
      handlers.set(action, handler);
    }),
  };
  const createMetadata = vi.fn(
    (init: MediaMetadataInit) => ({ ...init }) as unknown as MediaMetadata,
  );
  const controller = createWebMediaSessionController({
    getSession: () => session,
    createMetadata,
  });
  return { session, handlers, createMetadata, controller };
}

it("publishes metadata, playback state, and play/pause handlers, then clears on cleanup", () => {
  const { session, handlers, controller } = fakeMediaSession();
  const owner = {};
  const onPlay = vi.fn();
  const onPause = vi.fn();

  controller.activate(
    owner,
    { onPlay, onPause },
    {
      title: "B3Code",
      artist: "Read aloud",
      albumTitle: "Thread",
      artworkUrl: "https://a.test/i.png",
    },
    "playing",
  );

  expect(session.metadata).toEqual({
    title: "B3Code",
    artist: "Read aloud",
    album: "Thread",
    artwork: [{ src: "https://a.test/i.png" }],
  });
  expect(session.playbackState).toBe("playing");

  handlers.get("pause")?.({ action: "pause" });
  handlers.get("play")?.({ action: "play" });
  expect(onPause).toHaveBeenCalledOnce();
  expect(onPlay).toHaveBeenCalledOnce();

  controller.setPlaybackState(owner, "paused");
  expect(session.playbackState).toBe("paused");

  const capturedPlay = handlers.get("play");
  controller.clear(owner);
  expect(session.metadata).toBeNull();
  expect(session.playbackState).toBe("none");
  expect(handlers.get("play")).toBeNull();
  expect(handlers.get("pause")).toBeNull();

  // Even a stale browser callback captured before clear must not reach the old owner.
  capturedPlay?.({ action: "play" });
  expect(onPlay).toHaveBeenCalledOnce();
});

it("transfers ownership cleanly and ignores stale owner updates and cleanup", () => {
  const { session, handlers, controller } = fakeMediaSession();
  const first = {};
  const second = {};
  const firstControls = { onPlay: vi.fn(), onPause: vi.fn() };
  const secondControls = { onPlay: vi.fn(), onPause: vi.fn() };

  controller.activate(first, firstControls, { title: "First", artist: "A" }, "playing");
  const stalePlay = handlers.get("play");

  controller.activate(second, secondControls, { title: "Second", artist: "B" }, "paused");

  expect(controller.activeOwner).toBe(second);
  expect(session.metadata).toEqual({ title: "Second", artist: "B" });
  expect(session.playbackState).toBe("paused");

  // Stale owner state changes and clear must not disturb the new owner.
  controller.setPlaybackState(first, "playing");
  controller.clear(first);
  stalePlay?.({ action: "play" });

  expect(controller.activeOwner).toBe(second);
  expect(session.metadata).toEqual({ title: "Second", artist: "B" });
  expect(session.playbackState).toBe("paused");
  expect(firstControls.onPlay).not.toHaveBeenCalled();

  handlers.get("play")?.({ action: "play" });
  expect(secondControls.onPlay).toHaveBeenCalledOnce();

  controller.clear(second);
  expect(controller.activeOwner).toBeNull();
  expect(session.metadata).toBeNull();
  expect(session.playbackState).toBe("none");
});

it("degrades safely when Media Session, MediaMetadata, or specific actions are unsupported", () => {
  const unsupported = createWebMediaSessionController({
    getSession: () => null,
    createMetadata: () => null,
  });
  const owner = {};
  expect(() => {
    unsupported.activate(
      owner,
      { onPlay: vi.fn(), onPause: vi.fn() },
      { title: "B3Code" },
      "playing",
    );
    unsupported.setPlaybackState(owner, "paused");
    unsupported.clear(owner);
  }).not.toThrow();

  const partialSession: WebMediaSessionHost = {
    metadata: null,
    playbackState: "none",
    setActionHandler: vi.fn((action) => {
      if (action === "stop") throw new TypeError("Unsupported action");
    }),
  };
  const partial = createWebMediaSessionController({
    getSession: () => partialSession,
    createMetadata: () => null,
  });
  expect(() => {
    partial.activate(
      owner,
      { onPlay: vi.fn(), onPause: vi.fn(), onStop: vi.fn() },
      { title: "B3Code" },
      "playing",
    );
    partial.clear(owner);
  }).not.toThrow();
  expect(partialSession.metadata).toBeNull();
  expect(partialSession.playbackState).toBe("none");
});
