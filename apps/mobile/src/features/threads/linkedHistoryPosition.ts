import { useState } from "react";
import type { LayoutChangeEvent, ScrollViewHandle } from "@bake-native/react";

// Keep just the two page boundaries. A streaming reply can grow below the reader in
// the same layout, so the change in total content height cannot locate the old row.
class Boundary {
  top?: number;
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

  measured(id: string, top: number): number | undefined {
    if (this.first.id === id) {
      this.first.top = top;
      return;
    }
    const old = this.previous;
    if (this.restored || !old || old.id !== id || old.top === undefined) return;
    this.restored = true;
    // An absolute destination also handles browsers that already anchored this row.
    const offset = Math.max(0, old.offset + top - old.top);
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
    layoutFor(id: string) {
      if (id !== first && id !== next.previous?.id) return undefined;
      return (event: LayoutChangeEvent) => {
        const y = next.measured(id, event.nativeEvent.layout.y);
        if (y !== undefined) scroll.current?.scrollTo({ y, animated: false });
      };
    },
  };
}
