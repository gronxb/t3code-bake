// Which row a reader looks at, and where the list has to scroll so that it stays where it was when
// rows arrive above it: upstream's `maintainVisibleContentPosition`.
import type { RowGeometry } from "./row-geometry";

export interface VisiblePlaceOptions<Item> {
  readonly data?: boolean;
  readonly shouldRestorePosition?: (
    item: Item,
    index: number,
    data: ReadonlyArray<Item>,
  ) => boolean;
}

/** What the prop asks for when the data changes: nothing unless it is `true` or says `data`. */
export function visiblePlaceOptions<Item>(prop: unknown): VisiblePlaceOptions<Item> | undefined {
  if (prop === true) return {};
  if (typeof prop !== "object" || prop === null) return undefined;
  const options = prop as VisiblePlaceOptions<Item>;
  return options.data ? options : undefined;
}

/** A row on the screen: its key, where it is among the rows, and its top from the view's top. */
export interface VisiblePlace {
  readonly key: string;
  readonly position: number;
  readonly top: number;
}

/** The rows on the screen, from the first. */
export function visiblePlaces(
  rows: RowGeometry,
  view: { readonly scroll: number; readonly height: number; readonly headerSize: number },
): ReadonlyArray<VisiblePlace> {
  const from = view.scroll - view.headerSize;
  const { start, end } = rows.between(from, from + view.height);
  const places: VisiblePlace[] = [];
  for (let index = start; index <= end; index += 1) {
    const position = rows.positionAt(index)!;
    if (position >= from + view.height) break;
    places.push({ key: rows.keyAt(index)!, position, top: position - from });
  }
  return places;
}

/** The first of the places whose row is still there, if the new rows moved it. */
export function movedPlace(
  places: ReadonlyArray<VisiblePlace>,
  rows: RowGeometry,
  allowed: (index: number) => boolean,
): { readonly index: number; readonly top: number } | undefined {
  for (const place of places) {
    const index = rows.indexOf(place.key);
    if (index === undefined || !allowed(index)) continue;
    return rows.positionAt(index) === place.position ? undefined : { index, top: place.top };
  }
  return undefined;
}

interface HostScroll {
  readonly scrollOffset: number;
  readonly contentHeight: number;
  readonly viewportHeight: number;
}
const atEnd = (host: HostScroll) =>
  host.contentHeight - host.viewportHeight - host.scrollOffset <= 1;

/** Whether the host has scrolled to a row, from a place where the header was on the screen. */
export const reachedRow = (host: HostScroll, headerSize: number): boolean =>
  host.scrollOffset >= headerSize || atEnd(host);

/**
 * The offset that puts a row `top` below the view's top, once the host has scrolled to that row.
 * Near the end of the content the host cannot bring it all the way up: `fromRow`, the height of the
 * content from the row on, then says how far down it stopped.
 */
export function offsetForPlace(top: number, fromRow: number, host: HostScroll): number {
  const reached = atEnd(host) ? Math.max(0, host.viewportHeight - fromRow) : 0;
  return Math.max(0, host.scrollOffset + reached - top);
}
