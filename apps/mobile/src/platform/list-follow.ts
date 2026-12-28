import type { ListScrollEvent } from "@bake-native/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { ListState } from "./list-state";

/** A list is at its end only at the end itself, as upstream's threshold of 0 says. */
const AT_END = 1;

/** The host holds the lower edge while following and the upper edge while reading.
 * Holding a particular row across a collapse still requires a separate anchor. */
export function useEndFollow(state: ListState, wanted: boolean) {
  // A restored row stays put even inside the host's 24px end zone. Rejoin at the actual end.
  const [on, setOn] = useState(wanted && state.following);
  const seen = useRef(wanted);
  /** Where a list let go that stood at its end, and how long its rows were then. */
  const held = useRef<{ scroll: number; rows: number; opened: boolean } | null>(null);
  const goingToEnd = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the host's latest scroll distance at commit before enabling sticky scrolling, which immediately moves the viewport
  useLayoutEffect(() => {
    if (seen.current === wanted) return;
    seen.current = wanted;
    setOn(wanted && state.distanceFromEnd <= AT_END);
  }, [state, wanted]);

  // A row that is opened and closed again at the end leaves the list there without a scroll, so the
  // host reports nothing. The rows are as long as before then.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sizes of the rows live outside of React
  useEffect(
    () =>
      state.listen("totalSize", (rows: number) => {
        const at = held.current;
        if (at === null) return;
        if (rows > at.rows + AT_END) at.opened = true;
        else if (at.opened) {
          held.current = null;
          setOn(true);
        }
      }),
    [state],
  );

  return useMemo(
    () => ({
      follows: wanted && on,
      /**
       * Call it before the state that changes the rows, for the list must have let go when they
       * come. In one commit with them it would still go to its end, or keep the lower edge.
       */
      letGo() {
        goingToEnd.current = false;
        if (!wanted || !on) return;
        held.current =
          state.distanceFromEnd <= AT_END
            ? { scroll: state.scroll, rows: state.totalSize, opened: false }
            : null;
        flushSync(() => setOn(false));
      },
      scrolled(event: ListScrollEvent, moved: boolean) {
        if (held.current !== null) {
          // The host also reports without a scroll, for example before the new rows have come.
          if (Math.abs(event.scrollOffset - held.current.scroll) <= AT_END) return;
          held.current = null;
        }
        const left = event.contentHeight - event.viewportHeight - event.scrollOffset;
        // An answer that grows on the way there leaves an animated scroll a little short.
        if (left > AT_END && !(goingToEnd.current && event.isAtEnd)) {
          // The host still pins the last 24px. A reader who stops just short must stay there.
          if (moved && event.isAtEnd && on) setOn(false);
          return;
        }
        goingToEnd.current = false;
        setOn(true);
      },
      /** The app goes to the end. An animated way there ends in `scrolled`, or it would be a jump. */
      toEnd(animated: boolean) {
        held.current = null;
        goingToEnd.current = animated && state.distanceFromEnd > AT_END;
        if (!goingToEnd.current) setOn(true);
      },
    }),
    [on, state, wanted],
  );
}
