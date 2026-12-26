// Keeps an element that its parent stopped drawing until its `exiting` motion is over. It stays where
// its styles put it, so use it for views that lie over the page: a row would keep its space.
import { useState, type ReactElement } from "react";

import { LeavingContext } from "./reanimated";

interface Kept {
  readonly id: number;
  readonly element: ReactElement;
}

const isSame = (left: ReactElement | null, right: ReactElement | null) =>
  left?.type === right?.type && left?.key === right?.key;

export function Leaving(props: { readonly children: ReactElement | null }) {
  const next = props.children;
  const [{ now, gone }, setShown] = useState<{
    readonly now: Kept | null;
    readonly gone: ReadonlyArray<Kept>;
  }>(() => ({ now: next && { id: 0, element: next }, gone: [] }));
  const [count, setCount] = useState(1);
  const same = isSame(now?.element ?? null, next);
  if ((now?.element ?? null) !== next) {
    // The last element is remembered on each render, because it is needed once there is none.
    setShown({
      now: next && { id: same && now ? now.id : count, element: next },
      gone: same || !now ? gone : [...gone, now],
    });
    if (!same) setCount(count + 1);
  }
  const remove = (id: number) =>
    setShown((shown) => ({ ...shown, gone: shown.gone.filter((kept) => kept.id !== id) }));
  // One list for both, so a leaving element keeps its place in the tree and its state.
  return [...gone, ...(now ? [now] : [])].map(({ id, element }) => (
    <LeavingContext key={id} value={{ over: id === now?.id ? null : () => remove(id) }}>
      {element}
    </LeavingContext>
  ));
}
