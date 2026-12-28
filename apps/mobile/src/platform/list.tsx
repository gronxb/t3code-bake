import {
  List,
  useKeyboardState,
  type LayoutChangeEvent,
  type ListHandle,
  type ListScrollEvent,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from "@bake-native/react";
import {
  createContext,
  isValidElement,
  use,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";

import { useDragDismiss, useScrollGesture } from "./drag-dismiss";
import { useEndFollow } from "./list-follow";
import { isListAdjustment, listRows, nearEnd, type ListRow } from "./list-rows";
import { ListState } from "./list-state";
import type { NativeScrollEvent, NativeSyntheticEvent } from "./react-native-gaps";
import { useSharedValue, type SharedValue } from "./reanimated";
import { RowGeometry } from "./row-geometry";
import { target } from "./host-platform";
import { scrollEventOf } from "./scroll-event";
import { ScrollView, View } from "./views";
import { cn } from "../lib/cn";

export interface LegendListRenderItemProps<Item> {
  readonly item: Item;
  readonly index: number;
  readonly extraData?: any;
}
export type LegendListState = ListState;

interface VisibleAnchor {
  readonly key: string;
  readonly offset: number;
}
export interface LegendListRef {
  getState(): LegendListState;
  scrollToOffset(options: { offset: number; animated?: boolean }): Promise<void>;
  scrollToIndex(options: {
    index: number;
    animated?: boolean;
    /** Where in the view the row goes: 0 is its top, 1 its bottom. */
    viewPosition?: number;
    viewOffset?: number;
  }): Promise<void>;
  scrollToEnd(options?: { animated?: boolean }): Promise<void>;
  cancelScroll(): void;
  anchorVisibleContent(options?: { key?: string; hold?: boolean }): VisibleAnchor | undefined;
  clearCaches(options?: { mode?: "sizes" | "full" }): void;
  reportContentInset(inset: { bottom?: number }): void;
  /** Says a row's height before its layout does. */
  setItemSize(key: string, size: { width: number; height: number }): void;
}

type Part = ComponentType<any> | ReactElement | null | undefined;

const draw = (part: Part): ReactNode => {
  if (!part) return null;
  if (isValidElement(part)) return part;
  const Component = part as ComponentType;
  return <Component />;
};

/**
 * Upstream's options that have no effect here. The host's list bounces, keeps the visible rows in
 * place and draws its own scroll bar by the platform's rules; nothing in the app depends on them.
 * Real gaps of the engine among them: `refreshControl` (pull to refresh) and `itemLayoutAnimation`
 * (rows that glide to a new place).
 */
export interface UnusedListOptions {
  readonly alwaysBounceVertical?: boolean;
  readonly alwaysRender?: unknown;
  readonly applyWorkaroundForContentInsetHitTestBug?: boolean;
  readonly automaticallyAdjustKeyboardInsets?: boolean;
  readonly automaticallyAdjustsScrollIndicatorInsets?: boolean;
  readonly bounces?: boolean;
  readonly contentInsetAdjustmentBehavior?: string;
  readonly drawDistance?: number;
  readonly estimatedListSize?: { readonly height: number; readonly width: number };
  readonly freeze?: SharedValue<boolean>;
  readonly getFixedItemSize?: (item: any, index: number) => number | undefined;
  readonly getItemType?: (item: any, index: number) => string;
  readonly itemLayoutAnimation?: unknown;
  readonly itemsAreEqual?: (left: any, right: any) => boolean;
  readonly keyboardLiftBehavior?: string;
  readonly keyboardOffset?: unknown;
  readonly keyboardShouldPersistTaps?: string | boolean;
  readonly maintainScrollAtEndThreshold?: number;
  readonly nestedScrollEnabled?: boolean;
  readonly numColumns?: number;
  readonly refreshControl?: ReactElement;
  readonly refreshing?: boolean;
  readonly renderScrollComponent?: unknown;
  readonly scrollEventThrottle?: number;
  readonly scrollIndicatorInsets?: unknown;
  readonly scrollToOverflowEnabled?: boolean;
  readonly scrollsChildToFocus?: boolean;
  readonly scrollsToTop?: boolean;
  readonly sharedValues?: unknown;
  readonly showsHorizontalScrollIndicator?: boolean;
  readonly showsVerticalScrollIndicator?: boolean;
  readonly testID?: string;
  readonly viewabilityConfig?: unknown;
  readonly waitForInitialLayout?: boolean;
  readonly onMomentumScrollEnd?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

export interface LegendListProps<Item> extends UnusedListOptions {
  readonly data: ReadonlyArray<Item>;
  readonly renderItem: (props: LegendListRenderItemProps<Item>) => ReactNode;
  readonly keyExtractor?: (item: Item, index: number) => string;
  /** A list for other data: it starts anew. */
  readonly dataKey?: string;
  readonly extraData?: unknown;
  readonly estimatedItemSize?: number;
  readonly recycleItems?: boolean;
  readonly horizontal?: boolean;
  readonly scrollEnabled?: boolean;
  readonly alignItemsAtEnd?: boolean;
  readonly initialScrollAtEnd?: boolean;
  readonly initialScrollIndex?: number | { index: number; viewOffset?: number };
  readonly initialScrollOffset?: number;
  readonly maintainScrollAtEnd?: unknown;
  readonly maintainVisibleContentPosition?: unknown;
  /** Room that something over the list's end takes. */
  readonly contentInsetEndAdjustment?: SharedValue<number>;
  readonly contentInset?: { readonly top?: number; readonly bottom?: number };
  /** Keeps a row at the top of the view by adding room under the last row. */
  readonly anchoredEndSpace?: { readonly anchorIndex: number; readonly anchorOffset?: number };
  readonly ListHeaderComponent?: Part;
  readonly ListHeaderComponentStyle?: StyleProp<ViewStyle>;
  readonly ListFooterComponent?: Part;
  readonly ListFooterComponentStyle?: StyleProp<ViewStyle>;
  readonly ListEmptyComponent?: Part;
  readonly ItemSeparatorComponent?: Part;
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  readonly contentContainerClassName?: string;
  readonly keyboardDismissMode?: string;
  readonly onScrollBeginDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onScrollEndDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onViewableItemsChanged?: (change: {
    readonly viewableItems: Array<{ item: Item; isViewable: boolean }>;
  }) => void;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onLoad?: (info: { elapsedTimeInMs: number }) => void;
  readonly onReady?: () => void;
  readonly onItemSizeChanged?: (info: { itemKey: string; size: number; index: number }) => void;
  readonly onMetricsChange?: (metrics: { headerSize: number; footerSize: number }) => void;
  readonly onEndReached?: ((info: { distanceFromEnd: number }) => void) | null;
  readonly onEndReachedThreshold?: number | null;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly ref?: Ref<LegendListRef>;
}

/**
 * The parts of the content's style: what surrounds the rows, and what the scrolling box takes. The
 * rows take the sides because the web list places them against its edge regardless of padding.
 */
function splitContentStyle(style: StyleProp<ViewStyle>) {
  const {
    padding,
    paddingVertical,
    paddingTop = paddingVertical ?? padding,
    paddingBottom = paddingVertical ?? padding,
    paddingHorizontal,
    paddingLeft = paddingHorizontal ?? padding,
    paddingRight = paddingHorizontal ?? padding,
    gap,
    rowGap = gap,
    minHeight: _minHeight,
    flexGrow: _flexGrow,
    ...rest
  } = (StyleSheet.flatten(style) ?? {}) as Record<string, any>;
  return {
    top: paddingTop ?? 0,
    bottom: paddingBottom ?? 0,
    gap: rowGap ?? 0,
    sides: { paddingLeft: paddingLeft ?? 0, paddingRight: paddingRight ?? 0 },
    box: rest,
  };
}

interface RowContext {
  readonly key: string;
  readonly state: ListState;
}
const Row = createContext<RowContext | null>(null);

/** Calls back with how much of the row around this component is on the screen. */
export function useViewabilityAmount<_Item>(
  onChange: (token: { sizeVisible: number }) => void,
): void {
  const row = use(Row);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the host's scrolling, which happens outside React
  useEffect(() => {
    if (!row) return;
    let last = -1;
    const look = () => {
      const sizeVisible = row.state.sizeVisible(row.key);
      if (sizeVisible === last) return;
      last = sizeVisible;
      onChange({ sizeVisible });
    };
    look();
    const stops = [
      row.state.listen("scroll", look),
      row.state.listenToPosition(row.key, look),
      row.state.listen("scrollLength", look),
      row.state.listen("headerSize", look),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [onChange, row]);
}

/** The room under the last row, as high as what lies over it: the composer, and the keyboard. */
function EndSpace(props: { readonly value: SharedValue<number> }) {
  const subscribe = useCallback(
    (notify: () => void) => props.value.subscribe(notify),
    [props.value],
  );
  const snapshot = () => props.value.value;
  const height = useSyncExternalStore(subscribe, snapshot, snapshot);
  const keyboard = useKeyboardState();
  return (
    <View style={{ height: Math.max(0, height + (keyboard.visible ? keyboard.height : 0)) }} />
  );
}

export function LegendList<Item>(props: LegendListProps<Item>) {
  return props.horizontal ? (
    <HorizontalRow {...props} />
  ) : (
    <VerticalList key={props.dataKey} {...props} />
  );
}

/** The app's horizontal lists are short rows of chips, so all of them are drawn. */
function HorizontalRow<Item>(props: LegendListProps<Item>) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className={props.className}
      style={props.style}
      contentContainerStyle={props.contentContainerStyle}
    >
      {draw(props.ListHeaderComponent)}
      {props.data.map((item, index) => (
        <View key={props.keyExtractor?.(item, index) ?? index}>
          {props.renderItem({ item, index, extraData: props.extraData })}
        </View>
      ))}
      {draw(props.ListFooterComponent)}
    </ScrollView>
  );
}

function VerticalList<Item>({ ref, ...props }: LegendListProps<Item>) {
  const list = useRef<ListHandle>(null);
  // `List` takes only a number written in the source, so the caller's
  // `estimatedItemSize` cannot reach it, and both sides count with the same one.
  const estimate = 100;
  const { data, extraData, keyExtractor, renderItem } = props;
  const wanted = Boolean(props.maintainScrollAtEnd);
  const [state] = useState(
    () =>
      new ListState(
        new RowGeometry(estimate),
        props.initialScrollIndex === undefined && (wanted || props.initialScrollAtEnd === true),
      ),
  );
  const end = useEndFollow(state, wanted);
  const { follows } = end;
  const started = useRef(false);
  const portRef = useRef<HTMLElement | null>(null);
  const capturePort = (container: EventTarget | null) => {
    if (target !== "web" || typeof Element === "undefined" || !(container instanceof Element))
      return undefined;
    const port = container.firstElementChild;
    if (
      typeof HTMLElement === "undefined" ||
      !(port instanceof HTMLElement) ||
      port.getAttribute("role") !== "list"
    )
      return undefined;
    portRef.current = port;
    return port;
  };
  const drag = useDragDismiss(props.keyboardDismissMode);
  const { gesture, pointer } = useScrollGesture(
    props.onScrollBeginDrag,
    props.onScrollEndDrag,
    drag,
    false,
    (event) => {
      const port = capturePort(event.currentTarget);
      return port ? scrollEventOf({ currentTarget: port }) : undefined;
    },
  );
  const listPointer = pointer
    ? {
        ...pointer,
        onPointerDown(event: React.PointerEvent) {
          capturePort(event.currentTarget);
          (pointer.onPointerDown as (e: React.PointerEvent) => void)(event);
        },
      }
    : undefined;
  const readOffset = () => (target === "web" ? portRef.current?.scrollTop : undefined);
  const programmaticScroll = (run: () => void, destination?: number) =>
    gesture ? gesture.programmaticScroll(run, readOffset, destination) : run();
  const askedAt = useRef(-1);
  const content = splitContentStyle(props.contentContainerStyle);
  const top = content.top + (props.contentInset?.top ?? 0);
  const bottom = content.bottom + (props.contentInset?.bottom ?? 0);
  const header = Boolean(props.ListHeaderComponent) || top > 0;
  const { anchoredEndSpace, contentInsetEndAdjustment } = props;
  const footer =
    Boolean(props.ListFooterComponent) ||
    bottom > 0 ||
    anchoredEndSpace !== undefined ||
    contentInsetEndAdjustment !== undefined;
  const empty = Boolean(props.ListEmptyComponent);
  const keyOf = (item: Item, index: number) => keyExtractor?.(item, index) ?? String(index);
  const rows = listRows(data, { header, footer, empty, extraData });
  const keys = data.map(keyOf);

  const viewable = useRef<readonly string[] | null>(null);
  const tellViewable = () => {
    if (!props.onViewableItemsChanged || (state.scrollLength <= 0 && viewable.current === null))
      return;
    const { start, end: last } = state.visible;
    const visibleKeys: string[] = [];
    const viewableItems: Array<{ item: Item; isViewable: boolean }> = [];
    for (let index = start; index <= last; index++) {
      const key = state.rows.keyAt(index);
      if (key === undefined || state.sizeVisible(key) <= 0) continue;
      visibleKeys.push(key);
      viewableItems.push({ item: data[index]!, isViewable: true });
    }
    const previous = viewable.current;
    if (
      previous?.length === visibleKeys.length &&
      visibleKeys.every((key, i) => key === previous[i])
    )
      return;
    viewable.current = visibleKeys;
    props.onViewableItemsChanged({ viewableItems });
  };

  const visibilityFrame = useRef<number | null>(null);
  const latestReport = useRef<(() => void) | null>(null);
  const reportAfterMeasurement = useCallback(() => {
    if (!latestReport.current || visibilityFrame.current !== null) return;
    visibilityFrame.current = requestAnimationFrame(() => {
      visibilityFrame.current = null;
      latestReport.current?.();
    });
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list's state outlives renders and answers outside of them
  useLayoutEffect(() => {
    // While the header is visible the host holds it instead of the first message.
    const offset = state.scroll;
    const headerHeight = state.headerSize;
    const previousFirst =
      wanted &&
      !follows &&
      props.maintainVisibleContentPosition &&
      (state.isAtStart || (offset > 0 && offset < headerHeight)) &&
      state.dataKey === props.dataKey &&
      data.length > state.data.length
        ? state.rows.keyAt(0)
        : undefined;
    state.show({ dataKey: props.dataKey, data, keys, following: follows, estimate });
    if (visibilityFrame.current !== null) {
      cancelAnimationFrame(visibilityFrame.current);
      visibilityFrame.current = null;
    }
    latestReport.current = props.onViewableItemsChanged ? tellViewable : null;
    if (props.onViewableItemsChanged) tellViewable();
    else viewable.current = null;
    if (previousFirst !== undefined) {
      const added = state.positionByKey(previousFirst);
      if (added !== undefined && added > 0) {
        // Only the host knows the heights of rows recycled while a page is loading.
        // Keep its index goal through measurement, then restore the visible header gap.
        if (target === "web" && state.scrollLength > 0 && added > state.scrollLength) {
          const index = state.indexByKey(previousFirst)! + (header ? 1 : 0);
          programmaticScroll(() => list.current?.scrollToIndex({ index, animated: false }));
          const frame = requestAnimationFrame(() => {
            if (gesture?.isActive || state.scroll <= offset || headerHeight <= offset) return;
            const adjusted = state.scroll - (headerHeight - offset);
            programmaticScroll(() =>
              list.current?.scrollToOffset({ offset: adjusted, animated: false }),
            );
          });
          state.tell();
          return () => cancelAnimationFrame(frame);
        }
        const destination = offset + added;
        programmaticScroll(() =>
          list.current?.scrollToOffset({ offset: destination, animated: false }),
        );
        if (target === "web") {
          // Newly mounted rows report their real heights after the first estimate.
          const frame = requestAnimationFrame(() => {
            const measured = state.positionByKey(previousFirst);
            if (measured === undefined || gesture?.isActive) return;
            const adjusted = offset + measured + state.headerSize - headerHeight;
            if (Math.abs(adjusted - destination) < 1 || Math.abs(state.scroll - destination) > 1)
              return;
            programmaticScroll(() =>
              list.current?.scrollToOffset({ offset: adjusted, animated: false }),
            );
          });
          state.tell();
          return () => cancelAnimationFrame(frame);
        }
      }
    } else if (target === "web" && gesture?.hasContact && !gesture.isActive && portRef.current) {
      // Child List's useLayoutEffect syncs DOM scrollTop before this parent effect runs.
      const currentTop = portRef.current.scrollTop;
      const lastTop = gesture.lastOffset;
      if (lastTop !== undefined && Math.abs(currentTop - lastTop) > 0.5) {
        gesture.noteHostScroll(currentTop);
      }
    }
    state.tell();
  });

  const requestedBeforeLayout = useRef(false);
  const pendingAlignment = useRef<(() => void) | null>(null);
  const alignmentFrame = useRef<number | null>(null);
  const cancelAlignment = () => {
    pendingAlignment.current = null;
    if (alignmentFrame.current !== null) cancelAnimationFrame(alignmentFrame.current);
    alignmentFrame.current = null;
  };
  const alignWhenSized = () => {
    if (state.scrollLength <= 0 || !pendingAlignment.current) return;
    const align = pendingAlignment.current;
    pendingAlignment.current = null;
    align();
  };
  const toOffset = (offset: number, animated?: boolean) =>
    list.current?.scrollToOffset({ offset: Math.max(0, offset), animated: animated ?? false });

  // When the top cuts through a message, the host holds its top. A collapse
  // can instead ask to keep the following row at its current screen position.
  const holdFollowingRow = (index: number, key: string, offset: number) => {
    const above = state.rows.keyAt(index - 1);
    if (above === undefined || offset >= 0 || offset <= -state.scrollLength) return;
    const height = state.sizeAtIndex(index - 1);
    if (height <= -offset) return;
    const scroll = state.scroll;
    // The first layout frame delivers the resized row. Read its settled size once.
    alignmentFrame.current = requestAnimationFrame(() => {
      alignmentFrame.current = requestAnimationFrame(() => {
        alignmentFrame.current = null;
        if (
          gesture?.isActive ||
          gesture?.hasContact ||
          state.scroll !== scroll ||
          state.rows.keyAt(index) !== key ||
          state.rows.keyAt(index - 1) !== above
        )
          return;
        const shrink = height - state.sizeAtIndex(index - 1);
        if (shrink > 0) programmaticScroll(() => toOffset(scroll - shrink, false));
      });
    });
  };

  const jumpToIndex = ({
    index,
    animated,
    viewOffset = 0,
    viewPosition = 0,
  }: Parameters<LegendListRef["scrollToIndex"]>[0]) => {
    if (!started.current) requestedBeforeLayout.current = true;
    cancelAlignment();
    if (viewOffset === 0 && viewPosition === 0) {
      const hostIndex = index + (header ? 1 : 0);
      programmaticScroll(
        () => list.current?.scrollToIndex({ index: hostIndex, animated: animated ?? false }),
        animated && gesture && target === "web"
          ? state.headerSize + state.positionAtIndex(index)
          : undefined,
      );
      return;
    }
    // The host may not report a scroll by the next frame. Align the row before
    // the host clamps the destination, including rows near the end.
    const key = state.rows.keyAt(index);
    if (key === undefined) return;
    const dataKey = state.dataKey;
    const position = () => {
      if (state.dataKey !== dataKey || state.rows.keyAt(index) !== key) return;
      const rowTop = state.rows.positionAt(index);
      if (rowTop === undefined) return;
      const height = state.sizeAtIndex(index);
      const room = Math.max(0, state.scrollLength - height);
      const offset = Math.max(0, state.headerSize + rowTop - viewOffset - room * viewPosition);
      const estimated = !animated && viewPosition !== 0 && !state.sizes.has(key);
      programmaticScroll(() => toOffset(offset, animated), animated ? offset : undefined);
      return estimated ? height : undefined;
    };
    const align = () => {
      const height = position();
      // A newly mounted target may take less of the viewport than its estimate.
      // Only correct this jump during its first layout, never on later content edits.
      if (height !== undefined) {
        alignmentFrame.current = requestAnimationFrame(() => {
          alignmentFrame.current = null;
          if (
            state.scrollLength <= 0 ||
            gesture?.hasContact ||
            gesture?.isActive ||
            !state.sizes.has(key)
          )
            return;
          if (state.sizeAtIndex(index) !== height) position();
        });
      }
    };
    if (state.scrollLength <= 0 && viewPosition !== 0) pendingAlignment.current = align;
    else align();
  };
  useImperativeHandle(
    ref,
    (): LegendListRef => ({
      getState: () => state,
      async scrollToOffset({ offset, animated }) {
        if (!started.current) requestedBeforeLayout.current = true;
        cancelAlignment();
        programmaticScroll(() => toOffset(offset, animated), animated ? offset : undefined);
      },
      async scrollToIndex(options) {
        jumpToIndex(options);
      },
      async scrollToEnd(options) {
        if (!started.current) requestedBeforeLayout.current = true;
        cancelAlignment();
        const animated = options?.animated ?? false;
        end.toEnd(animated);
        programmaticScroll(
          () => list.current?.scrollToEnd({ animated }),
          animated ? Infinity : undefined,
        );
      },
      cancelScroll() {
        cancelAlignment();
      },
      anchorVisibleContent(options) {
        if (options?.hold !== false) end.letGo();
        const index = options?.key === undefined ? state.start : state.indexByKey(options.key);
        const key = index === undefined ? undefined : state.rows.keyAt(index);
        if (index === undefined || key === undefined) return undefined;
        const offset = state.scroll - state.headerSize - state.positionAtIndex(index);
        if (options?.hold !== false && options?.key !== undefined) {
          cancelAlignment();
          holdFollowingRow(index, key, offset);
        }
        return { key, offset };
      },
      clearCaches() {
        if (state.sizes.size === 0) return;
        state.rows.clearSizes();
        state.tell();
        reportAfterMeasurement();
      },
      reportContentInset() {},
      setItemSize(key, { height }) {
        if (state.rows.setSize(key, height)) {
          state.tell();
          reportAfterMeasurement();
        }
      },
    }),
    [end, gesture, header, state, reportAfterMeasurement],
  );

  const resized = () => {
    props.onMetricsChange?.({ headerSize: state.headerSize, footerSize: state.footerSize });
    state.tell();
  };
  const measure = (kind: "headerSize" | "footerSize") => (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (state.partMeasured(kind, height)) {
      resized();
      reportAfterMeasurement();
    }
  };

  const drawRow = ({ item: row }: { item: ListRow<Item> }) => {
    if (row.kind === "item") {
      const key = keyOf(row.item, row.index);
      return (
        <ItemRow
          key={key}
          itemKey={key}
          state={state}
          gap={row.index < data.length - 1 ? content.gap : 0}
          sides={content.sides}
          onSize={(size) => {
            if (!state.rows.setSize(key, size)) return;
            reportAfterMeasurement();
            props.onItemSizeChanged?.({ itemKey: key, size, index: row.index });
            state.tell();
          }}
        >
          {row.index > 0 ? draw(props.ItemSeparatorComponent) : null}
          {renderItem({ item: row.item, index: row.index, extraData })}
        </ItemRow>
      );
    }
    if (row.kind === "header")
      return (
        <View
          style={[{ ...content.sides, paddingTop: top }, props.ListHeaderComponentStyle]}
          onLayout={measure("headerSize")}
        >
          {draw(props.ListHeaderComponent)}
        </View>
      );
    if (row.kind === "empty")
      return <View style={content.sides}>{draw(props.ListEmptyComponent)}</View>;
    return (
      <View
        style={[{ ...content.sides, paddingBottom: bottom }, props.ListFooterComponentStyle]}
        onLayout={measure("footerSize")}
      >
        {draw(props.ListFooterComponent)}
        {anchoredEndSpace ? <AnchorSpace state={state} {...anchoredEndSpace} /> : null}
        {contentInsetEndAdjustment ? <EndSpace value={contentInsetEndAdjustment} /> : null}
      </View>
    );
  };

  const onScroll = (event: ListScrollEvent) => {
    drag?.scrolled();
    const moved = state.hostScrolled(event);
    end.scrolled(event, moved);
    alignWhenSized();
    tellViewable();
    const translated = {
      nativeEvent: {
        contentOffset: { x: 0, y: event.scrollOffset },
        contentSize: { width: 0, height: event.contentHeight },
        layoutMeasurement: { width: 0, height: event.viewportHeight },
      },
    };
    const prev = gesture?.lastEvent;
    const hostAdjustment =
      gesture?.hasContact &&
      !gesture.isActive &&
      prev !== undefined &&
      isListAdjustment(prev.nativeEvent, translated.nativeEvent, event.isAtEnd, follows);
    gesture?.scrolled(translated, props.onScrollBeginDrag, hostAdjustment);
    props.onScroll?.(translated);
    state.tell();
    // Once for each length of the data, as upstream's list does.
    if (!props.onEndReached || askedAt.current === data.length) return;
    if (!nearEnd(event, props.onEndReachedThreshold ?? 0.5)) return;
    askedAt.current = data.length;
    props.onEndReached({
      distanceFromEnd: event.contentHeight - event.viewportHeight - event.scrollOffset,
    });
  };

  const readyFrame = useRef<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the host frame before it reports a removed list as ready
  useLayoutEffect(
    () => () => {
      if (alignmentFrame.current !== null) cancelAnimationFrame(alignmentFrame.current);
      if (visibilityFrame.current !== null) cancelAnimationFrame(visibilityFrame.current);
      if (readyFrame.current !== null) cancelAnimationFrame(readyFrame.current);
    },
    [],
  );

  const start = () => {
    if (started.current || state.scrollLength === 0) return;
    started.current = true;
    const { initialScrollIndex, initialScrollOffset } = props;
    if (!requestedBeforeLayout.current) {
      if (initialScrollIndex !== undefined) {
        jumpToIndex(
          typeof initialScrollIndex === "number"
            ? { index: initialScrollIndex }
            : initialScrollIndex,
        );
      } else if (initialScrollOffset) programmaticScroll(() => toOffset(initialScrollOffset));
      else if (props.initialScrollAtEnd && data.length > 0)
        programmaticScroll(() => list.current?.scrollToEnd({ animated: false }));
    }
    const startedAt = performance.now();
    readyFrame.current = requestAnimationFrame(() => {
      readyFrame.current = null;
      props.onReady?.();
      props.onLoad?.({ elapsedTimeInMs: performance.now() - startedAt });
    });
  };
  const onLayout = (event: LayoutChangeEvent) => {
    state.viewportMeasured(event.nativeEvent.layout.height);
    props.onLayout?.(event);
    state.tell();
    start();
    alignWhenSized();
    tellViewable();
  };

  return (
    <View
      className={cn("min-h-0", props.className)}
      style={[{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }, props.style]}
      onLayout={onLayout}
      {...listPointer}
    >
      <List
        ref={list}
        className={props.contentContainerClassName}
        data={rows}
        estimatedItemHeight={estimate}
        keyExtractor={(row) =>
          row.kind === "item" ? `item:${keyOf(row.item, row.index)}` : row.kind
        }
        renderItem={drawRow}
        // A row keeps its own state here: upstream's rows reset themselves when they are reused by a
        // hook of its list, which this list has no counterpart for.
        recycleItems={false}
        alignToEnd={props.alignItemsAtEnd}
        stickyToBottom={follows}
        onScroll={onScroll}
        style={[{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }, content.box]}
      />
    </View>
  );
}

function ItemRow(props: {
  readonly itemKey: string;
  readonly state: ListState;
  readonly gap: number;
  readonly sides: { readonly paddingLeft: number; readonly paddingRight: number };
  readonly onSize: (size: number) => void;
  readonly children: ReactNode;
}) {
  const { itemKey, state } = props;
  const row = useMemo(() => ({ key: itemKey, state }), [itemKey, state]);
  return (
    <View
      style={{ ...props.sides, paddingBottom: props.gap }}
      onLayout={(event) => props.onSize(event.nativeEvent.layout.height)}
    >
      <Row value={row}>{props.children}</Row>
    </View>
  );
}

/** As much room as lets the anchor row reach the top of the view. */
function AnchorSpace(props: {
  readonly state: ListState;
  readonly anchorIndex: number;
  readonly anchorOffset?: number;
}) {
  const { anchorIndex, anchorOffset = 0, state } = props;
  const room = () =>
    Math.max(
      0,
      state.scrollLength - anchorOffset - (state.totalSize - state.positionAtIndex(anchorIndex)),
    );
  const subscribe = useCallback((notify: () => void) => state.listen("totalSize", notify), [state]);
  const height = useSyncExternalStore(subscribe, room, room);
  return <View style={{ height }} />;
}

export const AnimatedLegendList = LegendList;
/** The end of the content stays clear of the keyboard: see `EndSpace`. */
export const KeyboardAwareLegendList = LegendList;

export function useKeyboardScrollToEnd(options: {
  readonly listRef: RefObject<LegendListRef | null>;
}): {
  readonly freeze: SharedValue<boolean>;
  readonly scrollMessageToEnd: (options: {
    animated?: boolean;
    closeKeyboard?: boolean;
  }) => Promise<void>;
} {
  const freeze = useSharedValue(false);
  return {
    freeze,
    async scrollMessageToEnd({ animated }) {
      await options.listRef.current?.scrollToEnd({ animated });
    },
  };
}
