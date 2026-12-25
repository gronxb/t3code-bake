// When pointers on one view become a pinch, without a renderer of its own.

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Px that the distance between two pointers changes before a pinch starts. */
export const PINCH_SLOP = 8;

const centerOf = (points: ReadonlyArray<Point>): Point => ({
  x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
  y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
});

/** Twice the mean distance to the center: for two pointers, the distance between them. */
const spanOf = (points: ReadonlyArray<Point>): number => {
  if (points.length < 2) return 0;
  const center = centerOf(points);
  const distances = points.map((point) => Math.hypot(point.x - center.x, point.y - center.y));
  return (2 * distances.reduce((sum, distance) => sum + distance, 0)) / points.length;
};

export class PinchTracker {
  private readonly pointers = new Map<number, Point>();
  // The span that `from.scale` belongs to. A pointer that comes or goes sets both anew.
  private from = { span: 0, scale: 1 };
  active = false;

  private get points(): ReadonlyArray<Point> {
    return [...this.pointers.values()];
  }

  private get scale(): number {
    return this.from.span === 0
      ? this.from.scale
      : (this.from.scale * spanOf(this.points)) / this.from.span;
  }

  get ids(): ReadonlyArray<number> {
    return [...this.pointers.keys()];
  }

  /** Any pointer that is down. */
  get pointer(): (Point & { readonly id: number }) | undefined {
    const [first] = this.pointers;
    return first && { id: first[0], ...first[1] };
  }

  describe() {
    const { x, y } = centerOf(this.points);
    return { x, y, scale: this.scale, numberOfPointers: this.pointers.size };
  }

  private replace(change: () => void): void {
    const scale = this.active ? this.scale : 1;
    change();
    this.from = { span: spanOf(this.points), scale };
  }

  down(id: number, point: Point): void {
    this.replace(() => this.pointers.set(id, point));
  }

  move(id: number, point: Point): "wait" | "start" | "update" {
    if (!this.pointers.has(id)) return "wait";
    this.pointers.set(id, point);
    if (this.pointers.size < 2) return "wait";
    if (this.active) return "update";
    const span = spanOf(this.points);
    if (Math.abs(span - this.from.span) < PINCH_SLOP) return "wait";
    this.active = true;
    this.from = { span, scale: 1 };
    return "start";
  }

  /** True when this pointer ends the pinch. */
  up(id: number): boolean {
    if (!this.pointers.has(id)) return false;
    this.replace(() => this.pointers.delete(id));
    if (!this.active || this.pointers.size >= 2) return false;
    this.active = false;
    return true;
  }
}
