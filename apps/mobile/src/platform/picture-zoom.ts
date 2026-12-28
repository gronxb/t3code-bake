// How fingers zoom and move a picture that fills the screen, and turn to the next one. The numbers and
// rules are those of react-native-image-viewing 0.2.2 for Android, without a renderer.

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
/** `scale` counts from the picture's own size; x and y are the way from the middle of the screen. */
export interface Zoom extends Point {
  readonly scale: number;
}
/** A place to go to, over `duration` ms or at once. */
export interface ZoomStep extends Zoom {
  readonly duration: number;
}

const SCALE_MAX = 2;
const DOUBLE_TAP_MS = 300;
/** The part of a way past an edge that is not gone. */
const RESISTANCE = 0.75;

export const fitScale = (picture: Size, screen: Size): number =>
  Math.min(screen.width / picture.width, screen.height / picture.height);

const inside = (value: number, first: number, last: number) =>
  value > first ? first : value < last ? last : value;
const limitOffset = (offset: number, room: number) => (room <= 0 ? 0 : inside(offset, room, -room));
const distance = ([a, b]: ReadonlyArray<Point>) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);

export class PictureZoom {
  readonly rest: Zoom;
  private now: Zoom;
  private shown: Zoom;
  private startedWith = 1;
  private start: ReadonlyArray<Point> = [];
  private lastTap: number | null = null;
  private doubleTapped = false;
  private pinched = false;

  constructor(
    private readonly picture: Size,
    private readonly screen: Size,
  ) {
    this.rest = { scale: fitScale(picture, screen), x: 0, y: 0 };
    this.now = this.rest;
    this.shown = this.rest;
  }

  /** While true the pictures do not turn. */
  get zoomed(): boolean {
    return this.shown.scale !== this.rest.scale;
  }

  /** How far the picture may move from the middle before its edge comes in. */
  private room(scale: number): Point {
    return {
      x: (this.picture.width * scale - this.screen.width) / 2,
      y: (this.picture.height * scale - this.screen.height) / 2,
    };
  }

  private go(to: Zoom, duration = 0): ZoomStep {
    this.shown = to;
    return { ...to, duration };
  }

  /** At each finger that comes down; the second tap zooms in to the place under it, or back. */
  down(points: ReadonlyArray<Point>, time: number): ZoomStep | null {
    this.start = points;
    this.startedWith = points.length;
    if (points.length > 1) return null;
    this.doubleTapped = this.lastTap !== null && time - this.lastTap < DOUBLE_TAP_MS;
    this.lastTap = this.doubleTapped ? null : time;
    if (!this.doubleTapped) return null;
    if (this.zoomed) {
      this.now = this.rest;
    } else {
      const { x, y } = this.room(SCALE_MAX);
      const [touch] = points;
      const by = SCALE_MAX / this.now.scale;
      this.now = {
        scale: SCALE_MAX,
        x: limitOffset((this.screen.width / 2 - touch!.x) * by, x),
        y: limitOffset((this.screen.height / 2 - touch!.y) * by, y),
      };
    }
    return this.go(this.now, 300);
  }

  /** At each move, with every finger that is down. */
  move(points: ReadonlyArray<Point>): ZoomStep | null {
    if (this.doubleTapped) return null;
    if (this.startedWith === 2 && points.length === 2) return this.pinch(points);
    if (this.startedWith === 1 && points.length === 1 && this.now.scale > this.rest.scale)
      return this.pan(points[0]!);
    return null;
  }

  private pinch(points: ReadonlyArray<Point>): ZoomStep | null {
    const from = distance(this.start);
    if (from === 0) return null;
    const { rest, now } = this;
    let scale = (distance(points) / from) * now.scale;
    if (scale < rest.scale) scale += (rest.scale - scale) * RESISTANCE;
    this.pinched = true;
    let { x, y } = this.shown;
    if (now.scale > rest.scale && now.scale > scale) {
      // Smaller again: back to the middle on the way.
      const left = scale < rest.scale ? 0 : 1 - (now.scale - scale) / (now.scale - rest.scale);
      x = now.x * left;
      y = now.y * left;
    }
    return this.go({ scale, x, y });
  }

  private pan(point: Point): ZoomStep {
    const { scale } = this.now;
    const room = this.room(scale);
    const along = (axis: "x" | "y") => {
      if (room[axis] < 0) return this.now[axis];
      const wanted = this.now[axis] + point[axis] - this.start[0]![axis];
      return wanted + (inside(wanted, room[axis], -room[axis]) - wanted) * RESISTANCE;
    };
    return this.go({ scale, x: along("x"), y: along("y") });
  }

  /** When the last finger is gone. */
  up(): ZoomStep | null {
    const tapped = this.doubleTapped;
    this.doubleTapped = false;
    if (tapped || this.shown === this.now) return null;
    let { scale, x, y } = this.shown;
    if (this.pinched)
      scale = scale < this.rest.scale ? this.rest.scale : Math.min(scale, SCALE_MAX);
    this.pinched = false;
    const room = this.room(scale);
    x = limitOffset(x, room.x);
    y = limitOffset(y, room.y);
    this.now = { scale, x, y };
    return this.go(this.now, 100);
  }
}

/** Android's `OverScroller` with React Native's friction: px that a list goes on after the finger. */
export function flingDistance(velocity: number): number {
  if (velocity === 0) return 0;
  const decay = Math.log(0.78) / Math.log(0.9);
  // Friction times the drag of 160 px an inch.
  const drag = 0.015 * 9.80665 * 39.37 * 160 * 0.84;
  const slowing = Math.log((0.35 * Math.abs(velocity)) / drag);
  return Math.sign(velocity) * drag * Math.exp((decay / (decay - 1)) * slowing);
}

/** The page a strip of pages comes to rest at, as React Native's horizontal list with `pagingEnabled`. */
export function pageAfter(
  offset: number,
  velocity: number,
  { width, pages }: { readonly width: number; readonly pages: number },
): number {
  let before = Math.floor(offset / width);
  let after = Math.ceil(offset / width);
  let page = Math.round(offset / width);
  const aimed = Math.round((offset + flingDistance(velocity)) / width);
  if (velocity > 0 && before === after) after += 1;
  else if (velocity < 0 && before === after) before -= 1;
  if (velocity > 0 && page < after && aimed > before) page = after;
  else if (velocity < 0 && page > before && aimed < after) page = before;
  return Math.min(pages - 1, Math.max(0, page));
}
