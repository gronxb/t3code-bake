import { useLayoutEffect, useState } from "react";
import type { LayoutChangeEvent, ScrollViewHandle } from "@bake-native/react";
import type {
  ThreadFeedActivity,
  ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";

type LinkedRow =
  | { id: string; activity: ThreadFeedActivity; continued: boolean }
  | { id: string; entry: Extract<ThreadFeedEntry, { type: "message" | "sent-message" }> };

// Activities stay siblings even when paging changes both ends of their group.
// Their keys, expansion state and layout coordinates belong to the actual rows.
export function linkedHistoryRows(feed: readonly ThreadFeedEntry[]): LinkedRow[] {
  const rows: LinkedRow[] = [];
  for (const entry of feed) {
    if (entry.type === "activity-group") {
      entry.activities.forEach((activity, index) => {
        rows.push({ id: activity.id, activity, continued: index > 0 });
      });
    } else if (
      entry.type === "sent-message" ||
      (entry.type === "message" && entry.message.text.trim() !== "")
    ) {
      rows.push({ id: entry.id, entry });
    }
  }
  return rows;
}

function scrollTopOf(node: unknown) {
  if (!node || typeof node !== "object" || !("scrollTop" in node)) return;
  const top = node.scrollTop;
  return typeof top === "number" && Number.isFinite(top) ? top : undefined;
}

class Boundary {
  top?: number;
  constructor(readonly id: string | undefined) {}
}

export class LinkedHistoryPosition {
  readonly first: Boundary;
  readonly backup: Boundary;
  private offset: number;
  private restored = false;

  constructor(
    readonly thread: string,
    first: string | undefined,
    readonly previous?: Boundary,
    backup?: string,
    private readonly initialOffset = 0,
  ) {
    this.first = new Boundary(first);
    this.backup = new Boundary(backup);
    this.offset = initialOffset;
  }

  next(
    thread: string,
    first: string | undefined,
    backup?: string,
    survives?: (id: string) => boolean,
  ) {
    if (thread !== this.thread) return new LinkedHistoryPosition(thread, first, undefined, backup);
    if (first === this.first.id && backup === this.backup.id) return this;
    if (first === this.first.id) {
      // A live second row may change without moving the first or emitting layout.
      const next = new LinkedHistoryPosition(
        thread,
        first,
        this.restored ? undefined : this.previous,
        backup,
        this.offset,
      );
      next.first.top = this.first.top;
      return next;
    }
    // Until restoration completes, another page still owes the full displacement
    // from the original row. If that row folded away, use its measured neighbor.
    const old = [this.restored ? undefined : this.previous, this.first, this.backup].find(
      (row) => row?.top !== undefined && row.id !== undefined && (survives?.(row.id) ?? true),
    );
    return new LinkedHistoryPosition(thread, first, old, backup, this.offset);
  }

  scrolled(offset: number) {
    this.offset = offset;
  }

  restoredAt(node: unknown) {
    // A short page can clamp scrollTo to zero without emitting a scroll event.
    const top = scrollTopOf(node);
    if (top !== undefined) this.scrolled(top);
  }

  measuredAt(id: string, top: number, node: unknown) {
    // Native scrollTop reads host geometry. Only the surviving anchor needs it.
    if (this.restored || this.previous?.id !== id) return this.measured(id, top);
    const browserAnchors =
      typeof HTMLElement !== "undefined" &&
      node instanceof HTMLElement &&
      node.style.overflowAnchor !== "none";
    return this.measured(id, top, browserAnchors ? undefined : scrollTopOf(node));
  }

  measured(id: string, top: number, liveOffset?: number): number | undefined {
    if (this.first.id === id) this.first.top = top;
    if (this.backup.id === id) this.backup.top = top;
    const old = this.previous;
    if (this.restored || old?.id !== id || old.top === undefined) return;
    this.restored = true;
    const offset = Math.max(0, (liveOffset ?? this.initialOffset) + top - old.top);
    if (offset === (liveOffset ?? this.offset)) return;
    this.offset = offset;
    return offset;
  }
}

export function useLinkedHistoryPosition(
  thread: string,
  rows: readonly LinkedRow[],
  scroll: React.RefObject<ScrollViewHandle | null>,
) {
  const first = rows[0]?.id;
  const backup = rows[1]?.id;
  const [position, setPosition] = useState(
    () => new LinkedHistoryPosition(thread, first, undefined, backup),
  );
  const hasRows = first !== undefined;
  // Keep one owner of anchoring so the live offset includes only the reader's
  // movement while waiting for the layout callback.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disable the browser's independent anchoring while this scroller owns the position
  useLayoutEffect(() => {
    if (!hasRows) return;
    const node = scroll.current?.getScrollableNode?.();
    if (typeof HTMLElement === "undefined" || !(node instanceof HTMLElement)) return;
    const previous = node.style.overflowAnchor;
    node.style.overflowAnchor = "none";
    return () => {
      node.style.overflowAnchor = previous;
    };
  }, [scroll, hasRows]);
  const next = position.next(thread, first, backup, (id) => rows.some((row) => row.id === id));
  if (next !== position) setPosition(next);
  return {
    scrolled: (offset: number) => next.scrolled(offset),
    layoutFor(id: string) {
      if (id !== first && id !== backup && id !== next.previous?.id) return undefined;
      return (event: LayoutChangeEvent) => {
        const layout = event.nativeEvent.layout;
        const node = scroll.current?.getScrollableNode?.();
        const y = next.measuredAt(id, layout.y, node);
        if (y === undefined || !scroll.current) return;
        scroll.current.scrollTo({ y, animated: false });
        next.restoredAt(node);
      };
    },
  };
}
