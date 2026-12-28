// Where the rows of a list are. BakeNative's List keeps this to itself, so it is added up here from
// the rows' own layouts: a measured row has its height, every other row the estimate.

export interface RowBounds {
  readonly start: number;
  readonly end: number;
}

export class RowGeometry {
  readonly sizes = new Map<string, number>();
  private keys: ReadonlyArray<string> = [];
  private indexes = new Map<string, number>();
  private starts: number[] = [0];
  private stale = 0;
  private changes = 0;

  /** Row positions can change even when the sum of all heights stays the same. */
  get revision(): number {
    return this.changes;
  }

  constructor(private estimate: number) {}

  setRows(keys: ReadonlyArray<string>, estimate = this.estimate): void {
    if (keys === this.keys && estimate === this.estimate) return;
    let same = 0;
    if (estimate === this.estimate)
      while (same < keys.length && keys[same] === this.keys[same]) same += 1;
    if (same === keys.length && same === this.keys.length && estimate === this.estimate) return;
    this.changes += 1;
    this.keys = keys;
    this.estimate = estimate;
    this.indexes = new Map(keys.map((key, index) => [key, index]));
    this.stale = Math.min(this.stale, same);
  }

  /** True when the row's height is new. */
  setSize(key: string, size: number): boolean {
    const previous = this.sizes.get(key);
    if (previous === size) return false;
    this.sizes.set(key, size);
    const index = this.indexes.get(key);
    if (index !== undefined && (previous ?? this.estimate) !== size) {
      this.changes += 1;
      this.stale = Math.min(this.stale, index);
    }
    return true;
  }

  clearSizes(): void {
    if (this.sizes.size === 0) return;
    this.changes += 1;
    this.sizes.clear();
    this.stale = 0;
  }

  /** The top of a row, from the top of the first row. */
  positionAt(index: number): number | undefined {
    if (index < 0 || index >= this.keys.length) return undefined;
    this.settle(index);
    return this.starts[index];
  }
  sizeAt(index: number): number {
    return this.sizes.get(this.keys[index] ?? "") ?? this.estimate;
  }
  indexOf(key: string): number | undefined {
    return this.indexes.get(key);
  }
  keyAt(index: number): string | undefined {
    return this.keys[index];
  }
  get total(): number {
    this.settle(this.keys.length);
    return this.starts[this.keys.length] ?? 0;
  }

  /** The first and last row that touch the span. An empty list gives an empty range (0 to -1). */
  between(top: number, bottom: number): RowBounds {
    if (this.keys.length === 0) return { start: 0, end: -1 };
    const start = this.rowAt(top, true);
    return { start, end: Math.max(start, this.rowAt(bottom, false)) };
  }

  private rowAt(offset: number, inclusive: boolean): number {
    this.settle(this.keys.length);
    let low = 0;
    let high = this.keys.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      const position = this.starts[middle]!;
      if (position < offset || (inclusive && position === offset)) low = middle;
      else high = middle - 1;
    }
    return low;
  }
  private settle(until: number): void {
    for (; this.stale < until; this.stale += 1)
      this.starts[this.stale + 1] = this.starts[this.stale]! + this.sizeAt(this.stale);
  }
}
