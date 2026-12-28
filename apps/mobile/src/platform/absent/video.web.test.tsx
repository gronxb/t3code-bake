/** @jsxImportSource react */
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { VideoView, createVideoPlayer, useVideoPlayer, type VideoPlayer } from "./video.web";

function stubVideoElementMethods(video: HTMLVideoElement) {
  let paused = true;
  Object.defineProperties(video, {
    paused: { get: () => paused, configurable: true },
    play: {
      value: vi.fn(() => {
        paused = false;
        video.dispatchEvent(new Event("play"));
        video.dispatchEvent(new Event("playing"));
        return Promise.resolve();
      }),
      configurable: true,
    },
    pause: {
      value: vi.fn(() => {
        paused = true;
        video.dispatchEvent(new Event("pause"));
      }),
      configurable: true,
    },
    load: { value: vi.fn(), configurable: true },
  });
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("video.web VideoView and useVideoPlayer", () => {
  it("mounts a real <video> element with controls, fit, PiP, fullscreen flags, and live playback events", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const player = createVideoPlayer(null);
    const statuses: string[] = [];
    const playing: boolean[] = [];
    const requested: boolean[] = [];
    player.addListener("statusChange", (e) => statuses.push(e.status));
    player.addListener("playingChange", (e) => playing.push(e.isPlaying));
    player.addListener("playbackRequestedChange", (e) => requested.push(e.isPlaybackRequested));

    try {
      await act(async () => {
        root.render(
          <VideoView
            player={player}
            style={{ width: "100%", height: "100%" }}
            nativeControls
            contentFit="cover"
            allowsPictureInPicture={false}
            fullscreenOptions={{ enable: false }}
          />,
        );
      });

      const video = container.querySelector("video");
      expect(video).not.toBeNull();
      stubVideoElementMethods(video!);

      expect(video!.controls).toBe(true);
      expect(video!.hasAttribute("playsinline")).toBe(true);
      expect(video!.getAttribute("webkit-playsinline")).toBe("true");
      expect(video!.style.objectFit).toBe("cover");
      expect(video!.hasAttribute("disablepictureinpicture")).toBe(true);
      expect(video!.getAttribute("controlslist")).toBe("nofullscreen");

      await act(async () => {
        await player.replaceAsync({
          uri: "https://media.test/sample.mp4",
          contentType: "progressive",
        });
      });
      expect(video!.src).toBe("https://media.test/sample.mp4");

      await act(async () => {
        video!.dispatchEvent(new Event("loadedmetadata"));
      });
      expect(player.status).toBe("readyToPlay");
      expect(statuses).toEqual(["loading", "readyToPlay"]);

      await act(async () => {
        player.play();
      });
      expect(player.playing).toBe(true);
      expect(playing).toEqual([true]);
      expect(requested).toEqual([true]);

      await act(async () => {
        player.pause();
      });
      expect(player.playing).toBe(false);
      expect(playing).toEqual([true, false]);
      expect(requested).toEqual([true, false]);

      // Updating props removes restrictions cleanly.
      await act(async () => {
        root.render(
          <VideoView
            player={player}
            nativeControls={false}
            contentFit="fill"
            allowsPictureInPicture
            fullscreenOptions={{ enable: true }}
          />,
        );
      });
      expect(video!.controls).toBe(false);
      expect(video!.style.objectFit).toBe("fill");
      expect(video!.hasAttribute("disablepictureinpicture")).toBe(false);
      expect(video!.hasAttribute("controlslist")).toBe(false);
    } finally {
      await act(async () => root.unmount());
      player.release();
    }
  });

  it("reports standard fullscreenchange and Safari webkit fullscreen transitions without duplicate calls", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const player = createVideoPlayer(null);
    const onEnter = vi.fn();
    const onExit = vi.fn();

    let fullscreenTarget: Element | null = null;
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenTarget,
    });

    try {
      await act(async () => {
        root.render(
          <VideoView player={player} onFullscreenEnter={onEnter} onFullscreenExit={onExit} />,
        );
      });

      const video = container.querySelector("video")!;
      expect(video).not.toBeNull();

      // Standard Fullscreen API transition.
      fullscreenTarget = video;
      await act(async () => {
        document.dispatchEvent(new Event("fullscreenchange"));
        // Redundant webkit event while already fullscreen must not double-fire.
        video.dispatchEvent(new Event("webkitbeginfullscreen"));
      });
      expect(onEnter).toHaveBeenCalledTimes(1);
      expect(onExit).not.toHaveBeenCalled();

      fullscreenTarget = null;
      await act(async () => {
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(onExit).toHaveBeenCalledTimes(1);

      // Safari webkit-only fullscreen transition.
      await act(async () => {
        video.dispatchEvent(new Event("webkitbeginfullscreen"));
      });
      expect(onEnter).toHaveBeenCalledTimes(2);
      await act(async () => {
        video.dispatchEvent(new Event("webkitendfullscreen"));
      });
      expect(onExit).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => root.unmount());
      player.release();
      if (originalDescriptor) {
        Object.defineProperty(document, "fullscreenElement", originalDescriptor);
      } else {
        Reflect.deleteProperty(document, "fullscreenElement");
      }
    }
  });

  it("keeps useVideoPlayer alive across StrictMode double-mount and releases on real unmount", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const holder: { player: VideoPlayer | null } = { player: null };

    function Host() {
      const player = useVideoPlayer(null, (created) => {
        created.muted = true;
      });
      holder.player = player;
      return <VideoView player={player} />;
    }

    await act(async () => {
      root.render(
        <StrictMode>
          <Host />
        </StrictMode>,
      );
    });

    const player = holder.player;
    expect(player).not.toBeNull();
    if (!player) throw new Error("expected player");
    expect(player.muted).toBe(true);
    const video = container.querySelector("video")!;
    stubVideoElementMethods(video);

    // Still active after StrictMode mount/remount.
    await act(async () => {
      await player.replaceAsync("https://media.test/strict.mp4");
    });
    expect(video.src).toBe("https://media.test/strict.mp4");

    // Real unmount releases the player after the microtask.
    await act(async () => root.unmount());
    await Promise.resolve();
    await expect(player.replaceAsync("https://media.test/after.mp4")).rejects.toThrow("released");
  });
});
