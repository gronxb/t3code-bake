import { describe, expect, it } from "vite-plus/test";

import { PressTrack } from "./pressTrack";

const at = (clientX: number, timeStamp: number) => ({ clientX, timeStamp });
const NONE = { held: false, dragged: false };

describe("PressTrack", () => {
  it("tells a hold from the host's times", () => {
    const track = new PressTrack();
    track.onPointerDown(at(10, 1_000));
    track.onPointerUp(at(10, 1_499));
    expect(track.take()).toEqual(NONE);
    track.onPointerDown(at(10, 2_000));
    track.onPointerUp(at(10, 2_500));
    expect(track.take()).toEqual({ held: true, dragged: false });
  });

  it("tells a drag to either side", () => {
    const track = new PressTrack();
    for (const [x, dragged] of [
      [108, false],
      [109, true],
      [91, true],
    ] as const) {
      track.onPointerDown(at(100, 0));
      track.onPointerUp(at(x, 10));
      expect(track.take().dragged).toBe(dragged);
    }
  });

  it("keeps nothing for a press without a pointer", () => {
    const track = new PressTrack();
    track.onPointerDown(at(0, 0));
    track.onPointerUp(at(50, 900));
    track.take();
    expect(track.take()).toEqual(NONE);
    track.onPointerDown(at(0, 1_000));
    expect(track.take()).toEqual(NONE);
  });
});
