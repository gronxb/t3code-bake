import type { NativeScrollEvent } from "./react-native-gaps";

/** One row of the host's list: the parts around the items are rows of their own. */
export type ListRow<Item> =
  | { readonly kind: "header" | "footer" | "empty" }
  | { readonly kind: "item"; readonly item: Item; readonly index: number };

export function listRows<Item>(
  data: ReadonlyArray<Item>,
  parts: {
    readonly header: boolean;
    readonly footer: boolean;
    readonly empty: boolean;
    /** Not read here: the rows show it, so a new one has to make a new list. */
    readonly extraData?: unknown;
  },
): ReadonlyArray<ListRow<Item>> {
  const rows: Array<ListRow<Item>> = data.map((item, index) => ({ kind: "item", item, index }));
  if (parts.header) rows.unshift({ kind: "header" });
  if (data.length === 0 && parts.empty) rows.push({ kind: "empty" });
  if (parts.footer) rows.push({ kind: "footer" });
  return rows;
}

/** Whether the end is near enough to ask for more: `threshold` counts in heights of the view. */
export const nearEnd = (
  scroll: {
    readonly scrollOffset: number;
    readonly contentHeight: number;
    readonly viewportHeight: number;
  },
  threshold: number,
): boolean =>
  scroll.contentHeight - scroll.viewportHeight - scroll.scrollOffset <=
  threshold * scroll.viewportHeight;

/** Measured rows above the reader match the change in content height, or stay within resting
 * jitter (<= 4px) when rows below grow in the same turn. At the bottom, also match follow/clamp. */
export function isListAdjustment(
  previous: NativeScrollEvent,
  next: NativeScrollEvent,
  atEnd: boolean,
  follows: boolean,
) {
  const dy = next.contentOffset.y - previous.contentOffset.y;
  const growth = next.contentSize.height - previous.contentSize.height;
  const viewport = next.layoutMeasurement.height - previous.layoutMeasurement.height;
  if (dy === 0) return false;
  if (
    viewport === 0 &&
    growth * dy > 0 &&
    (Math.abs(dy - growth) <= 1 || (Math.abs(dy) <= 4 && Math.abs(dy) <= Math.abs(growth) + 1))
  ) {
    return true;
  }
  if (!atEnd) return false;
  const oldEnd = Math.max(0, previous.contentSize.height - previous.layoutMeasurement.height);
  const newEnd = Math.max(0, next.contentSize.height - next.layoutMeasurement.height);
  const change = newEnd - oldEnd;
  return (follows || change < 0) && change * dy > 0 && Math.abs(dy - change) <= 2;
}
