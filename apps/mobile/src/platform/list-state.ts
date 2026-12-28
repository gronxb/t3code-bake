import type { ListScrollEvent } from "@bake-native/react";

import type { RowGeometry } from "./row-geometry";

type Channel =
  | "isAtEnd"
  | "isFollowingEnd"
  | "rowRevision"
  | "totalSize"
  | "headerSize"
  | "footerSize"
  | "scroll"
  | "scrollLength";

/** How near its end the host calls a list "at its end". */
const NEAR_END = 24;

/** What a list knows about itself between two scroll events of the host. */
export class ListState {
  dataKey: unknown = undefined;
  data: ReadonlyArray<any> = [];
  headerSize = 0;
  footerSize = 0;
  scroll = 0;
  scrollLength = 0;
  following: boolean;
  private seen = false;
  private hostLength = 0;
  private hostAtEnd = false;
  /** The own `contentLength` when the host last spoke, or when the list let go of its end. */
  private lengthThen = 0;
  private readonly listeners = new Map<string, Set<(value: any) => void>>();
  private last: Partial<Record<Channel, unknown>> = {};

  constructor(
    readonly rows: RowGeometry,
    following: boolean,
  ) {
    this.following = following;
  }

  get rowRevision(): number {
    return this.rows.revision;
  }
  get totalSize(): number {
    return this.rows.total;
  }
  get contentLength(): number {
    return this.headerSize + this.rows.total + this.footerSize;
  }
  get distanceFromEnd(): number {
    // A list that follows its end is there until the host reports otherwise.
    if (!this.seen && this.following) return 0;
    const length = this.seen ? this.hostLength + this.grown : this.contentLength;
    return Math.max(0, length - this.scrollLength - this.scroll);
  }
  get isAtEnd(): boolean {
    if (!this.seen) return this.following || this.distanceFromEnd <= 1;
    return this.hostAtEnd && (this.grown === 0 || this.distanceFromEnd <= NEAR_END);
  }
  /**
   * What came below without a scroll. The host speaks only when the list scrolls, and a list that
   * let go of its end stands still while an answer grows out of sight.
   */
  private get grown(): number {
    return this.following ? 0 : Math.max(0, this.contentLength - this.lengthThen);
  }
  get isAtStart(): boolean {
    return this.scroll <= 0 && (this.seen || !this.following);
  }
  get isFollowingEnd(): boolean {
    return this.following && this.isAtEnd;
  }
  get visible() {
    const top = this.scroll - this.headerSize;
    return this.rows.between(top, top + this.scrollLength);
  }
  get start(): number {
    return this.visible.start;
  }
  get end(): number {
    return this.visible.end;
  }
  get startBuffered(): number {
    return this.visible.start;
  }
  get endBuffered(): number {
    return this.visible.end;
  }
  get sizes(): ReadonlyMap<string, number> {
    return this.rows.sizes;
  }
  positionAtIndex = (index: number): number => this.rows.positionAt(index) ?? 0;
  positionByKey = (key: string): number | undefined => {
    const index = this.rows.indexOf(key);
    return index === undefined ? undefined : this.rows.positionAt(index);
  };
  sizeAtIndex = (index: number): number => this.rows.sizeAt(index);
  indexByKey = (key: string): number | undefined => this.rows.indexOf(key);
  // The host owns the rows' views, and no measure answers at once.
  elementAtIndex = (_index: number): any => undefined;

  /** How much of a row is on the screen. */
  sizeVisible(key: string): number {
    const position = this.positionByKey(key);
    if (position === undefined) return 0;
    const top = position + this.headerSize - this.scroll;
    const bottom = top + this.rows.sizeAt(this.rows.indexOf(key)!);
    return Math.max(0, Math.min(bottom, this.scrollLength) - Math.max(top, 0));
  }

  listen = (channel: Channel, notify: (value: any) => void): (() => void) =>
    this.on(channel, notify);
  listenToPosition = (_key: string, notify: () => void): (() => void) =>
    this.on("rowRevision", notify);

  /** Takes the rows of a render; `tell` passes on what they change. */
  show(content: {
    readonly dataKey: unknown;
    readonly data: ReadonlyArray<any>;
    readonly keys: ReadonlyArray<string>;
    readonly following: boolean;
    readonly estimate: number;
  }): void {
    this.dataKey = content.dataKey;
    this.data = content.data;
    if (this.following && !content.following) this.lengthThen = this.contentLength;
    this.following = content.following;
    this.rows.setRows(content.keys, content.estimate);
  }

  viewportMeasured(height: number): void {
    this.scrollLength = height;
  }

  /** Whether the header or footer has another height than before. */
  partMeasured(part: "headerSize" | "footerSize", height: number): boolean {
    if (this[part] === height) return false;
    this[part] = height;
    return true;
  }

  /** Takes what the host said; `tell` passes it on. */
  hostScrolled(event: ListScrollEvent): boolean {
    const moved = this.seen && event.scrollOffset !== this.scroll;
    this.seen = true;
    this.scroll = event.scrollOffset;
    this.hostLength = event.contentHeight;
    this.scrollLength = event.viewportHeight;
    this.hostAtEnd = event.isAtEnd;
    this.lengthThen = this.contentLength;
    return moved;
  }

  /** Tells each listener whose value is not what it was last told. */
  tell(): void {
    for (const channel of this.listeners.keys() as MapIterator<Channel>) {
      const value = this[channel];
      if (Object.is(this.last[channel], value)) continue;
      this.last[channel] = value;
      // A listener can resubscribe while handling this value. Notify the original set once.
      const subscribers = [...this.listeners.get(channel)!];
      for (const notify of subscribers) notify(value);
    }
  }

  private on(channel: Channel, notify: (value: any) => void): () => void {
    let listeners = this.listeners.get(channel);
    if (!listeners) this.listeners.set(channel, (listeners = new Set()));
    if (listeners.size === 0) this.last[channel] = this[channel];
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  }
}
