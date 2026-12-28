import { useState } from "react";
import type { LayoutChangeEvent, ScrollViewHandle } from "@bake-native/react";

// Keep just the two page boundaries. A streaming reply can grow below the reader in
// the same layout, so the change in total content height cannot locate the old row.
class Boundary {
  top?: number;
  lastActivity: string | undefined;
  height = 0;
  offset = 0;
  constructor(readonly id: string | undefined) {}
}

export class LinkedHistoryPosition {
  readonly first: Boundary;
  private restored = false;

  constructor(
    readonly thread: string,
    id: string | undefined,
    readonly previous?: Boundary,
  ) {
    this.first = new Boundary(id);
    this.first.offset = previous?.offset ?? 0;
  }

  next(thread: string, first: string | undefined) {
    if (thread === this.thread && first === this.first.id) return this;
    return new LinkedHistoryPosition(
      thread,
      first,
      thread === this.thread ? this.first : undefined,
    );
  }

  scrolled(offset: number) {
    this.first.offset = offset;
  }

  restoredAt(node: unknown) {
    // A short page can clamp scrollTo to zero without emitting a scroll event.
    if (
      node &&
      typeof node === "object" &&
      "scrollTop" in node &&
      typeof node.scrollTop === "number"
    ) {
      this.scrolled(node.scrollTop);
    }
  }

  measured(id: string, top: number, lastActivity?: string, height = 0): number | undefined {
    if (this.first.id === id) {
      this.first.top = top;
      this.first.lastActivity = lastActivity;
      this.first.height = height;
    }
    const old = this.previous;
    if (this.restored || !old || old.top === undefined) return;
    // A group takes its ID from its first activity. When a page extends it at
    // the start, the last activity still identifies the same bottom edge.
    if (old.id !== id && (!lastActivity || lastActivity !== old.lastActivity)) return;
    this.restored = true;
    // An absolute destination also handles browsers that already anchored this row.
    const growth = old.id === id ? 0 : height - old.height;
    const offset = Math.max(0, old.offset + top - old.top + growth);
    if (offset === this.first.offset) return;
    this.first.offset = offset;
    return offset;
  }
}

export function useLinkedHistoryPosition(
  thread: string,
  first: string | undefined,
  scroll: React.RefObject<ScrollViewHandle | null>,
) {
  const [position, setPosition] = useState(() => new LinkedHistoryPosition(thread, first));
  const next = position.next(thread, first);
  if (next !== position) setPosition(next);
  return {
    scrolled: (offset: number) => next.scrolled(offset),
    layoutFor(id: string, lastActivity?: string) {
      if (
        id !== first &&
        id !== next.previous?.id &&
        (!lastActivity || lastActivity !== next.previous?.lastActivity)
      )
        return undefined;
      return (event: LayoutChangeEvent) => {
        const layout = event.nativeEvent.layout;
        const y = next.measured(id, layout.y, lastActivity, layout.height);
        if (y === undefined || !scroll.current) return;
        scroll.current.scrollTo({ y, animated: false });
        next.restoredAt(scroll.current.getScrollableNode?.());
      };
    },
  };
}
