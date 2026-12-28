import { describe, expect, it } from "vite-plus/test";

import { fitScale, flingDistance, pageAfter, PictureZoom } from "./picture-zoom";

const screen = { width: 400, height: 800 };
// Fits at 0.4: 400 by 300.
const photo = { width: 1000, height: 750 };
const at = (x: number, y: number) => ({ x, y });
const double = (zoom: PictureZoom, point: { x: number; y: number }, time = 0) => {
  zoom.down([point], time);
  zoom.up();
  const step = zoom.down([point], time + 200);
  zoom.up();
  return step;
};

describe("PictureZoom", () => {
  it("fits the picture into the screen", () => {
    expect(fitScale(photo, screen)).toBe(0.4);
    expect(new PictureZoom(photo, screen).rest).toEqual({ scale: 0.4, x: 0, y: 0 });
  });

  it("brings the place of a double tap to the middle, and back with the next one", () => {
    const zoom = new PictureZoom(photo, screen);
    // 100 px left of the middle at five times the size.
    expect(double(zoom, at(100, 400))).toEqual({ scale: 2, x: 500, y: 0, duration: 300 });
    expect(zoom.zoomed).toBe(true);
    expect(double(zoom, at(100, 400), 1000)).toEqual({ scale: 0.4, x: 0, y: 0, duration: 300 });
    expect(zoom.zoomed).toBe(false);
    // Not past the edge of the picture: 2000 by 1500 leaves 800 and 350.
    expect(double(zoom, at(0, 0), 2000)).toMatchObject({ x: 800, y: 350 });
  });

  it.each(["center", "vertical", "pinch"])(
    "leaves centered zoom after %s with a double tap",
    (how) => {
      const zoom = new PictureZoom(photo, screen);
      if (how === "pinch") {
        zoom.down([at(150, 400), at(250, 400)], 0);
        zoom.move([at(100, 400), at(300, 400)]);
        zoom.up();
      } else {
        double(zoom, at(200, how === "vertical" ? 300 : 400));
      }
      expect(zoom.zoomed).toBe(true);
      expect(double(zoom, at(200, 400), 1000)).toEqual({ ...zoom.rest, duration: 300 });
      expect(zoom.zoomed).toBe(false);
    },
  );

  it("takes two slow taps for two taps", () => {
    const zoom = new PictureZoom(photo, screen);
    zoom.down([at(100, 400)], 0);
    zoom.up();
    expect(zoom.down([at(100, 400)], 300)).toBeNull();
  });

  it("follows two fingers and stops at twice the picture's own size", () => {
    const zoom = new PictureZoom(photo, screen);
    zoom.down([at(100, 400)], 0);
    zoom.down([at(100, 400), at(200, 400)], 10);
    expect(zoom.move([at(50, 400), at(250, 400)])).toEqual({ scale: 0.8, x: 0, y: 0, duration: 0 });
    expect(zoom.move([at(0, 0), at(0, 1000)])!.scale).toBeCloseTo(4);
    // The finger that stays does not move the picture.
    expect(zoom.move([at(80, 0)])).toBeNull();
    expect(zoom.up()).toEqual({ scale: 2, x: 0, y: 0, duration: 100 });
  });

  it("gives way below the fitted size and comes back", () => {
    const zoom = new PictureZoom(photo, screen);
    zoom.down([at(100, 400), at(300, 400)], 0);
    expect(zoom.move([at(150, 400), at(250, 400)])!.scale).toBeCloseTo(0.35);
    expect(zoom.up()).toEqual({ scale: 0.4, x: 0, y: 0, duration: 100 });
    expect(zoom.zoomed).toBe(false);
  });

  it("goes back to the middle while it gets smaller", () => {
    const zoom = new PictureZoom(photo, screen);
    double(zoom, at(100, 400));
    zoom.down([at(0, 400), at(200, 400)], 1000);
    // From 2 to 1.2, half of the way to 0.4.
    const step = zoom.move([at(0, 400), at(120, 400)])!;
    expect(step.scale).toBeCloseTo(1.2);
    expect(step.x).toBeCloseTo(250);
    // 1200 px wide leaves 400 at each side.
    expect(zoom.up()!.x).toBeCloseTo(250);
  });

  it("moves a zoomed picture, with resistance past its edge", () => {
    const zoom = new PictureZoom(photo, screen);
    double(zoom, at(200, 400));
    zoom.down([at(200, 400)], 1000);
    expect(zoom.move([at(300, 350)])).toEqual({ scale: 2, x: 100, y: -50, duration: 0 });
    // 100 px past the edge at 800 leave 25.
    expect(zoom.move([at(1100, 400)])).toMatchObject({ x: 825, y: 0 });
    expect(zoom.up()).toEqual({ scale: 2, x: 800, y: 0, duration: 100 });
  });

  it.each([
    { width: 4000, height: 200 },
    { width: 100, height: 4000 },
  ])("centers panoramas and tall screenshots on axes that fit ($width x $height)", (picture) => {
    const zoom = new PictureZoom(picture, screen);
    expect(double(zoom, at(200, 400))).toMatchObject({ x: 0, y: 0, scale: 2 });
  });

  it("centers a panned photo when a pinch brings its height inside the screen", () => {
    const zoom = new PictureZoom(photo, screen);
    double(zoom, at(200, 300));
    zoom.down([at(100, 400), at(300, 400)], 1000);
    zoom.move([at(150, 400), at(250, 400)]);
    expect(zoom.up()).toMatchObject({ scale: 1, y: 0 });
  });

  it("holds the side that fits the screen", () => {
    // Fits at 0.1, and at twice its size it is only 400 px high.
    const zoom = new PictureZoom({ width: 4000, height: 200 }, screen);
    double(zoom, at(200, 400));
    zoom.down([at(200, 400)], 1000);
    const y = zoom.move([at(200, 400)])!.y;
    expect(zoom.move([at(150, 700)])).toMatchObject({ x: -50, y });
  });

  it("does not move a picture that is not zoomed", () => {
    const zoom = new PictureZoom(photo, screen);
    zoom.down([at(200, 400)], 0);
    expect(zoom.move([at(100, 400)])).toBeNull();
    expect(zoom.up()).toBeNull();
  });
});

describe("pageAfter", () => {
  const strip = { width: 400, pages: 3 };
  it("goes to the nearer page when the finger stops", () => {
    expect(pageAfter(190, 0, strip)).toBe(0);
    expect(pageAfter(210, 0, strip)).toBe(1);
  });
  it("goes one page on with a fling, never two and never past the ends", () => {
    expect(pageAfter(40, 2000, strip)).toBe(1);
    expect(pageAfter(40, 20_000, strip)).toBe(1);
    expect(pageAfter(760, -2000, strip)).toBe(1);
    expect(pageAfter(800, 2000, strip)).toBe(2);
    expect(pageAfter(0, -2000, strip)).toBe(0);
  });
  it("goes back when the fling is too weak to pass the middle", () => {
    expect(flingDistance(100)).toBeLessThan(20);
    expect(pageAfter(40, 100, strip)).toBe(0);
  });
});
