/** @jsxImportSource react */
import * as NodeFS from "node:fs";
import { registerWebModule } from "@bake-native/core";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import type {
  VideoPlayer as VideoModule,
  VideoPlayerEvent,
} from "../../../native/video-player/VideoPlayer.native";

import { NotInThisVersionError } from "./errors";
import * as desktopView from "./video-desktop-view";
import * as macosVideo from "./video.macos";
import * as windowsVideo from "./video.windows";

beforeAll(() => {
  // jsdom lacks the visibility query used by the modal focus trap.
  if (typeof Element.prototype.checkVisibility === "function") return;
  Object.defineProperty(Element.prototype, "checkVisibility", {
    configurable: true,
    value(this: Element) {
      return this.isConnected && !this.closest("[hidden]");
    },
  });
  return () => {
    Reflect.deleteProperty(Element.prototype, "checkVisibility");
  };
});

function createFakeHost(options?: { readonly surfaceViewName?: string }) {
  let nextId = 41;
  const listeners = new Set<(event: VideoPlayerEvent) => void>();
  const unsubscribe = vi.fn();

  const host: VideoModule & { readonly surfaceViewName?: string } = {
    ...(options?.surfaceViewName !== undefined
      ? {
          surfaceViewName: options.surfaceViewName,
          [`surfaceView_${options.surfaceViewName}`]: true,
        }
      : {}),
    create: vi.fn(() => nextId++),
    onEvent: vi.fn((listener: (event: VideoPlayerEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    }),
    load: vi.fn(async () => {}),
    clear: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    configure: vi.fn(),
    release: vi.fn(),
    thumbnail: vi.fn(async () => ({
      uri: "file:///cache/frame.jpg",
      width: 128,
      height: 72,
    })),
  };

  return {
    host,
    unsubscribe,
    emit(event: VideoPlayerEvent) {
      for (const listener of listeners) {
        listener(event);
      }
    },
    listenerCount: () => listeners.size,
  };
}

function registerDesktopHost(host: Record<string, unknown>) {
  registerWebModule("VideoPlayer", host);
}

describe("desktop video platform glue", () => {
  afterEach(() => {
    registerDesktopHost({});
    vi.unstubAllGlobals();
  });

  it("exports shared desktop VideoView, useVideoPlayer, and VideoPreviewModal for windows and macos", () => {
    expect(windowsVideo.VideoView).toBe(desktopView.VideoView);
    expect(macosVideo.VideoView).toBe(desktopView.VideoView);
    expect(windowsVideo.useVideoPlayer).toBe(desktopView.useVideoPlayer);
    expect(macosVideo.useVideoPlayer).toBe(desktopView.useVideoPlayer);
    const shared =
      'export { VideoPreviewModal, type VideoPreviewSource } from "./PlayerVideoPreviewModal";';
    for (const platform of ["windows", "macos"]) {
      expect(
        NodeFS.readFileSync(
          "src/components/ui/VideoPreviewModal." + platform + ".tsx",
          "utf8",
        ).trim(),
      ).toBe(shared);
    }
  });

  it("rejects a mismatched surface name before allocating an audio track", () => {
    const { host } = createFakeHost({ surfaceViewName: "OtherSurface" });
    registerDesktopHost(host as unknown as Record<string, unknown>);
    const player = desktopView.createVideoPlayer(null);
    try {
      player.play();
      expect(host.create).not.toHaveBeenCalled();
      expect(host.play).not.toHaveBeenCalled();
      expect(desktopView.hasDesktopVideoSurface()).toBe(false);
    } finally {
      player.release();
    }
  });

  it("fails closed on older hosts without the exact video surface and never allocates or plays sound", async () => {
    const oldHost = createFakeHost();
    registerDesktopHost(oldHost.host as unknown as Record<string, unknown>);
    expect(desktopView.hasDesktopVideoSurface()).toBe(false);

    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    let capturedPlayer: desktopView.VideoPlayer | null = null;

    function Clip() {
      const player = desktopView.useVideoPlayer("https://media.test/clip.mp4");
      capturedPlayer = player;
      return <desktopView.VideoView player={player} />;
    }

    try {
      await act(async () => {
        root.render(<Clip />);
      });

      expect(oldHost.host.create).not.toHaveBeenCalled();
      expect(oldHost.host.onEvent).not.toHaveBeenCalled();
      expect(oldHost.host.load).not.toHaveBeenCalled();
      expect(oldHost.host.play).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="desktop-video-surface"]')).toBeNull();
      expect(container.textContent).toContain("Video: not in this version");

      expect(capturedPlayer).not.toBeNull();
      await expect(
        capturedPlayer!.replaceAsync("https://media.test/clip.mp4"),
      ).rejects.toBeInstanceOf(NotInThisVersionError);
      capturedPlayer!.play();
      expect(oldHost.host.create).not.toHaveBeenCalled();
      expect(oldHost.host.play).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
    }

    // Check is evaluated dynamically at runtime (not cached at import): registering the view later unlocks playback.
    const newHost = createFakeHost({ surfaceViewName: "VideoSurface" });
    registerDesktopHost(newHost.host as unknown as Record<string, unknown>);
    expect(desktopView.hasDesktopVideoSurface()).toBe(true);
    const latePlayer = desktopView.createVideoPlayer("https://media.test/late.mp4");
    expect(newHost.host.create).toHaveBeenCalledTimes(1);
    expect(newHost.host.load).toHaveBeenCalledWith(41, "https://media.test/late.mp4");
    latePlayer.release();
    expect(newHost.host.release).toHaveBeenCalledWith(41);
  });

  it("binds one native track under StrictMode, drives accessible controls from native events without broad progress rerenders, and cleans up", async () => {
    const { host, unsubscribe, emit, listenerCount } = createFakeHost({
      surfaceViewName: "VideoSurface",
    });
    registerDesktopHost(host as unknown as Record<string, unknown>);

    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const onFullscreenEnter = vi.fn();
    const onFullscreenExit = vi.fn();
    let clipRenders = 0;

    function Clip() {
      clipRenders += 1;
      const player = windowsVideo.useVideoPlayer("https://media.test/clip.mp4");
      return (
        <windowsVideo.VideoView
          player={player}
          contentFit="contain"
          nativeControls
          fullscreenOptions={{ enable: true }}
          onFullscreenEnter={onFullscreenEnter}
          onFullscreenExit={onFullscreenExit}
        />
      );
    }

    try {
      await act(async () => {
        root.render(
          <StrictMode>
            <Clip />
          </StrictMode>,
        );
      });

      expect(host.create).toHaveBeenCalledTimes(1);
      expect(host.onEvent).toHaveBeenCalledTimes(1);
      expect(host.load).toHaveBeenCalledExactlyOnceWith(41, "https://media.test/clip.mp4");
      expect(container.querySelectorAll('[data-testid="desktop-video-surface"]')).toHaveLength(1);

      // Ready + progress events update only the progress leaf without rerendering the parent Clip/VideoView.
      await act(async () => {
        emit({
          playerId: 41,
          kind: "status",
          status: "readyToPlay",
          currentTime: 0,
          duration: 30,
        });
      });
      const rendersAfterReady = clipRenders;

      await act(async () => {
        emit({ playerId: 41, kind: "progress", currentTime: 5, duration: 30 });
        emit({ playerId: 41, kind: "progress", currentTime: 12, duration: 30 });
      });
      expect(clipRenders).toBe(rendersAfterReady);
      expect(container.querySelector('[data-testid="desktop-video-time"]')?.textContent).toBe(
        "0:12 / 0:30",
      );

      // Play / Pause accessible button toggles native playback.
      const playButton = container.querySelector('[aria-label="Play video"]') as HTMLElement | null;
      expect(playButton).not.toBeNull();
      await act(async () => {
        playButton!.click();
      });
      expect(host.play).toHaveBeenCalledWith(41);

      await act(async () => {
        emit({ playerId: 41, kind: "playing", active: true, currentTime: 12.5, duration: 30 });
      });
      const pauseButton = container.querySelector(
        '[aria-label="Pause video"]',
      ) as HTMLElement | null;
      expect(pauseButton).not.toBeNull();
      await act(async () => {
        pauseButton!.click();
      });
      expect(host.pause).toHaveBeenCalledWith(41);

      // Seek slider dispatches native seek via keyboard without any polling timer.
      const slider = container.querySelector(
        '[role="slider"][aria-label="Seek video"]',
      ) as HTMLElement | null;
      expect(slider).not.toBeNull();
      await act(async () => {
        slider!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      });
      expect(host.seek).toHaveBeenCalledWith(41, 13);

      // Ended state transitions button to Replay; pressing Replay seeks to 0 and plays.
      await act(async () => {
        emit({ playerId: 41, kind: "ended", currentTime: 30, duration: 30 });
      });
      const replayButton = container.querySelector(
        '[aria-label="Replay video"]',
      ) as HTMLElement | null;
      expect(replayButton).not.toBeNull();
      await act(async () => {
        replayButton!.click();
      });
      expect(host.seek).toHaveBeenLastCalledWith(41, 0);
      expect(host.play).toHaveBeenCalledTimes(2);

      // Fullscreen toggle opens Modal with a single surface and fires callbacks cleanly.
      const enterFs = container.querySelector(
        '[aria-label="Enter fullscreen"]',
      ) as HTMLElement | null;
      expect(enterFs).not.toBeNull();
      await act(async () => {
        enterFs!.click();
      });
      expect(onFullscreenEnter).toHaveBeenCalledTimes(1);
      expect(document.body.querySelectorAll('[data-testid="desktop-video-surface"]')).toHaveLength(
        1,
      );

      const exitFs = document.body.querySelector(
        '[aria-label="Exit fullscreen"]',
      ) as HTMLElement | null;
      expect(exitFs).not.toBeNull();
      await act(async () => {
        exitFs!.click();
      });
      expect(onFullscreenExit).toHaveBeenCalledTimes(1);
      expect(container.querySelectorAll('[data-testid="desktop-video-surface"]')).toHaveLength(1);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }

    expect(host.release).toHaveBeenCalledExactlyOnceWith(41);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(listenerCount()).toBe(0);
  });

  it("omits desktop controls when nativeControls is false and exits fullscreen cleanly on unmount", async () => {
    const { host } = createFakeHost({ surfaceViewName: "VideoSurface" });
    registerDesktopHost(host as unknown as Record<string, unknown>);

    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onFullscreenExit = vi.fn();

    function Controlled(props: { readonly showControls: boolean }) {
      const player = macosVideo.useVideoPlayer(null);
      return (
        <macosVideo.VideoView
          player={player}
          nativeControls={props.showControls}
          onFullscreenExit={onFullscreenExit}
        />
      );
    }

    try {
      await act(async () => {
        root.render(<Controlled showControls={false} />);
      });
      expect(container.querySelector('[data-testid="desktop-video-controls"]')).toBeNull();

      await act(async () => {
        root.render(<Controlled showControls />);
      });
      const enterFs = container.querySelector(
        '[aria-label="Enter fullscreen"]',
      ) as HTMLElement | null;
      expect(enterFs).not.toBeNull();
      await act(async () => {
        enterFs!.click();
      });
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }

    expect(onFullscreenExit).toHaveBeenCalledTimes(1);
    expect(host.release).toHaveBeenCalledTimes(1);
  });
});
