import { Dynamic } from "./Dynamic";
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
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";

import { listRows, nearEnd, type ListRow } from "./list-rows";
import { ListState } from "./list-state";
import type { NativeScrollEvent, NativeSyntheticEvent } from "./react-native-gaps";
import { useSharedValue, type SharedValue } from "./reanimated";
import { RowGeometry } from "./row-geometry";
import { ScrollView, View } from "./views";
import {
  movedPlace,
  offsetForPlace,
  reachedRow,
  visiblePlaceOptions,
  visiblePlaces,
} from "./visible-place";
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
  return <Dynamic as={Component} />;
};

/**
 * Upstream's options that have no effect here. The host's list bounces, keeps the visible rows in
 * place and draws its own scroll bar by the platform's rules; nothing in the app depends on them.
 * Real gaps of the engine among them: `refreshControl` (pull to refresh), `itemLayoutAnimation`
 * (rows that glide to a new place), `keyboardDismissMode` (dragging the keyboard away).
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
  readonly keyboardDismissMode?: string;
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
  readonly onScrollBeginDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onScrollEndDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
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
  /** Keeps the rows on the screen in place when the data changes above them. */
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
 * rows take the sides: the web list places them against its edge, whatever its padding (#1170).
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
    const stops = [row.state.listen("scroll", look), row.state.listen("totalSize", look)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [onChange, row]);
}

/** The room under the last row, as high as what lies over it: the composer, and the keyboard. */
function EndSpace(props: { readonly value: SharedValue<number> }) {
  const [height, setHeight] = useState(() => props.value.value);
  const keyboard = useKeyboardState();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows a shared value, which changes outside React
  useEffect(() => {
    setHeight(props.value.value);
    return props.value.subscribe(() => setHeight(props.value.value));
  }, [props.value]);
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
  // Engine gap (#1170): `List` takes only a number written in the source, so the caller's
  // `estimatedItemSize` cannot reach it, and both sides count with the same one.
  const estimate = 100;
  const { data, extraData, keyExtractor, renderItem } = props;
  const follows = Boolean(props.maintainScrollAtEnd);
  const [state] = useState(
    () => new ListState(new RowGeometry(estimate), follows || props.initialScrollAtEnd === true),
  );
  const started = useRef(false);
  const askedAt = useRef(-1);
  /** The row the host was told to scroll to, and where on the screen it belongs. */
  const returning = useRef<{ readonly key: string; readonly top: number } | null>(null);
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list's state outlives renders and answers outside of them
  useLayoutEffect(() => {
    // The host keeps the place itself when its first row changes. Under a header it does not, and
    // with the header on the screen that is for the list to do.
    const keeps = visiblePlaceOptions<Item>(props.maintainVisibleContentPosition);
    const { headerSize, scroll } = state;
    const places =
      keeps && header && scroll < headerSize && !state.isFollowingEnd
        ? visiblePlaces(state.rows, { scroll, height: state.scrollLength, headerSize })
        : [];
    const allowed = (index: number) =>
      keeps?.shouldRestorePosition?.(data[index]!, index, data) ?? true;
    state.show({ dataKey: props.dataKey, data, keys, following: follows, estimate });
    const moved = movedPlace(places, state.rows, allowed);
    if (moved) {
      returning.current = { key: keys[moved.index]!, top: moved.top };
      list.current?.scrollToIndex({ index: moved.index + 1, animated: false });
    }
    state.tell();
  });

  const toOffset = (offset: number, animated?: boolean) =>
    list.current?.scrollToOffset({ offset: Math.max(0, offset), animated: animated ?? false });

  useImperativeHandle(
    ref,
    (): LegendListRef => ({
      getState: () => state,
      async scrollToOffset({ offset, animated }) {
        toOffset(offset, animated);
      },
      async scrollToIndex({ index, animated, viewOffset = 0, viewPosition = 0 }) {
        const hostIndex = index + (header ? 1 : 0);
        list.current?.scrollToIndex({ index: hostIndex, animated: animated ?? false });
        if (viewOffset === 0 && viewPosition === 0) return;
        // The host puts the row at the top and measures the rows it passed; then it moves back.
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const room = (state.scrollLength - state.sizeAtIndex(index)) * viewPosition;
        toOffset(state.scroll - viewOffset - Math.max(0, room), animated);
      },
      async scrollToEnd(options) {
        list.current?.scrollToEnd({ animated: options?.animated ?? false });
      },
      cancelScroll() {},
      anchorVisibleContent(options) {
        const index = options?.key === undefined ? state.start : state.indexByKey(options.key);
        const key = index === undefined ? undefined : state.rows.keyAt(index);
        if (index === undefined || key === undefined) return undefined;
        return { key, offset: state.scroll - state.headerSize - state.positionAtIndex(index) };
      },
      clearCaches() {
        state.rows.clearSizes();
      },
      reportContentInset() {},
      setItemSize(key, { height }) {
        if (state.rows.setSize(key, height)) state.tell();
      },
    }),
    [header, state],
  );

  const resized = () => {
    props.onMetricsChange?.({ headerSize: state.headerSize, footerSize: state.footerSize });
    state.tell();
  };
  const measure = (kind: "headerSize" | "footerSize") => (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (state.partMeasured(kind, height)) resized();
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

  const viewable = useRef("");
  const tellViewable = () => {
    if (!props.onViewableItemsChanged) return;
    const inView = data.filter((item, index) => state.sizeVisible(keyOf(item, index)) > 0);
    const keys = JSON.stringify(inView.map((item) => keyOf(item, data.indexOf(item))));
    if (keys === viewable.current) return;
    viewable.current = keys;
    props.onViewableItemsChanged({
      viewableItems: inView.map((item) => ({ item, isViewable: true })),
    });
  };

  /** The host puts a row at the view's top; this moves it to its place, once the host is there. */
  const putBack = (event: ListScrollEvent) => {
    const place = returning.current;
    if (!place || !reachedRow(event, state.headerSize)) return;
    returning.current = null;
    const position = state.positionByKey(place.key);
    if (position === undefined) return;
    toOffset(offsetForPlace(place.top, state.contentLength - state.headerSize - position, event));
  };

  const onScroll = (event: ListScrollEvent) => {
    state.hostScrolled(event);
    putBack(event);
    tellViewable();
    props.onScroll?.({
      nativeEvent: {
        contentOffset: { x: 0, y: event.scrollOffset },
        contentSize: { width: 0, height: event.contentHeight },
        layoutMeasurement: { width: 0, height: event.viewportHeight },
      },
    });
    state.tell();
    // Once for each length of the data, as upstream's list does.
    if (!props.onEndReached || askedAt.current === data.length) return;
    if (!nearEnd(event, props.onEndReachedThreshold ?? 0.5)) return;
    askedAt.current = data.length;
    props.onEndReached({
      distanceFromEnd: event.contentHeight - event.viewportHeight - event.scrollOffset,
    });
  };

  const start = () => {
    if (started.current || state.scrollLength === 0) return;
    started.current = true;
    const { initialScrollIndex, initialScrollOffset } = props;
    if (initialScrollIndex !== undefined) {
      const index =
        typeof initialScrollIndex === "number" ? initialScrollIndex : initialScrollIndex.index;
      list.current?.scrollToIndex({ index: index + (header ? 1 : 0), animated: false });
    } else if (initialScrollOffset) toOffset(initialScrollOffset);
    else if (props.initialScrollAtEnd && data.length > 0)
      list.current?.scrollToEnd({ animated: false });
    const startedAt = performance.now();
    requestAnimationFrame(() => {
      props.onReady?.();
      props.onLoad?.({ elapsedTimeInMs: performance.now() - startedAt });
    });
  };
  const onLayout = (event: LayoutChangeEvent) => {
    state.viewportMeasured(event.nativeEvent.layout.height);
    props.onLayout?.(event);
    state.tell();
    start();
  };

  return (
    <View
      className={cn("min-h-0", props.className)}
      style={[{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }, props.style]}
      onLayout={onLayout}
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
  const [height, setHeight] = useState(room);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the rows' measured heights, which change outside React
  useEffect(() => {
    const update = () => setHeight(room());
    update();
    return state.listen("totalSize", update);
  }, [anchorIndex, anchorOffset, state]);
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
