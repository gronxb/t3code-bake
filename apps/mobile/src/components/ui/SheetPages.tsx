import { useEffect, useState, type ReactNode } from "react";

import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "../../platform/reanimated";
import { withClampedSpring } from "../../platform/motion-values";
import { View } from "../../platform/views";
import type { SheetPage } from "./Sheet.types";

/** UIKit's own spring for a pushed page, as React Navigation documents it. */
const PUSH = { mass: 3, damping: 500, stiffness: 1000, overshootClamping: true } as const;

/** How far a page is moved: `depth` 1 above the shown one is off the edge, below it moves a third. */
export function pageOffset(depth: number, width: number): number {
  if (depth >= 0) return Math.min(1, depth) * width;
  return Math.max(-1, depth) * 0.3 * width;
}

function Page(props: {
  readonly index: number;
  readonly shown: SharedValue<number>;
  readonly width: SharedValue<number>;
  readonly hidden: boolean;
  readonly inert: boolean;
  readonly children: ReactNode;
}) {
  const { index, shown, width } = props;
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: pageOffset(index - shown.value, width.value) }],
  }));
  return (
    <Animated.View
      className={props.hidden ? "hidden" : "absolute inset-0 bg-sheet"}
      pointerEvents={props.inert ? "none" : "auto"}
      style={style}
    >
      {props.children}
    </Animated.View>
  );
}

/** The sheet's content and the pages over it. A page slides in from the right and out again. */
export function SheetPages(props: {
  readonly children: ReactNode;
  readonly pages: ReadonlyArray<SheetPage>;
}) {
  const { pages } = props;
  const depth = pages.length;
  const shown = useSharedValue(depth);
  const width = useSharedValue(0);
  // `leaving` are the pages above the top one, until they have slid out.
  const [last, setLast] = useState<{
    readonly pages: ReadonlyArray<SheetPage>;
    readonly leaving: ReadonlyArray<SheetPage>;
    readonly moving: boolean;
  }>({ pages, leaving: [], moving: false });
  if (last.pages !== pages) {
    const before = [...last.pages, ...last.leaving];
    setLast({
      pages,
      leaving: before.slice(depth).filter(({ key }) => !pages.some((page) => page.key === key)),
      moving: last.moving || last.pages.length !== depth,
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the slide once the page is there
  useEffect(() => {
    if (shown.get() === depth) return;
    shown.set(
      withClampedSpring(depth, PUSH, (finished) => {
        if (finished) setLast((now) => ({ ...now, leaving: [], moving: false }));
      }),
    );
  }, [depth, shown]);

  const layers = [{ key: "", children: props.children }, ...pages, ...last.leaving];
  return (
    <View
      className="flex-1 overflow-hidden"
      onLayout={(event) => width.set(event.nativeEvent.layout.width)}
    >
      {/* All stay mounted under the top one, so a form keeps its scroll position. */}
      {layers.map((layer, index) => (
        <Page
          key={layer.key}
          index={index}
          shown={shown}
          width={width}
          hidden={index !== depth && !last.moving}
          inert={index !== depth}
        >
          {layer.children}
        </Page>
      ))}
    </View>
  );
}
