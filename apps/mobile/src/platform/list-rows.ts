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
