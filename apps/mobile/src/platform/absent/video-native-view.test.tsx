/** @jsxImportSource react */
import { registerWebModule } from "@bake-native/core";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { VideoPlayer as VideoModule } from "../../../native/video-player/VideoPlayer.native";
import { VideoView, useVideoPlayer } from "./video.ios";
import * as android from "./video.android";

it("binds one native track per committed player and releases it after the last unmount", async () => {
  const unsubscribe = vi.fn();
  const host = {
    create: vi.fn(() => 41),
    onEvent: vi.fn(() => unsubscribe),
    load: vi.fn(async () => {}),
    clear: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    configure: vi.fn(),
    release: vi.fn(),
    thumbnail: vi.fn(async () => ({ uri: "file:///cache/frame.jpg", width: 90, height: 60 })),
  } satisfies VideoModule;
  registerWebModule("VideoPlayer", host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  function Clip() {
    const player = useVideoPlayer("https://media.test/clip.mp4");
    return <VideoView player={player} />;
  }
  try {
    expect(android.VideoView).toBe(VideoView);
    await act(async () =>
      root.render(
        <StrictMode>
          <Clip />
        </StrictMode>,
      ),
    );
    expect(host.create).toHaveBeenCalledTimes(1);
    expect(host.onEvent).toHaveBeenCalledTimes(1);
    expect(host.load).toHaveBeenCalledExactlyOnceWith(41, "https://media.test/clip.mp4");
    expect(host.release).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(host.release).toHaveBeenCalledExactlyOnceWith(41);
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
