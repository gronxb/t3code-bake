import { expect, it } from "vite-plus/test";

import { TouchTrack } from "./touchTrack";

it("tells the press after two fingers or a drag from a plain one", () => {
  const track = new TouchTrack();
  track.down(1);
  track.up(1, 100);
  expect(track.endsGesture(101)).toBe(false);

  track.down(1);
  track.down(2);
  track.up(1, 200);
  track.up(2, 210);
  expect(track.endsGesture(211)).toBe(true);

  track.down(1);
  track.markGesture();
  expect(track.endsGesture(300)).toBe(true);
  track.up(1, 310);
  expect(track.endsGesture(311)).toBe(true);

  track.down(1);
  track.up(1, 400);
  expect(track.endsGesture(401)).toBe(false);
});

it("lets a press without a finger through after a gesture", () => {
  const track = new TouchTrack();
  track.down(1);
  track.down(2);
  track.up(2, 100);
  track.up(1, 100);
  expect(track.endsGesture(5_000)).toBe(false);
  expect(track.isTouch(101)).toBe(true);
  expect(track.isTouch(5_000)).toBe(false);
});
