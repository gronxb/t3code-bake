import {
  List,
  View,
  type ListHandle,
  type ListScrollEvent,
  type StyleProp,
  type ViewStyle,
} from "@bake-native/react";
import {
  isValidElement,
  useImperativeHandle,
  useMemo,
  useRef,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";

import { listRows, nearEnd, type ListRow } from "./list-rows";
import type { NativeScrollEvent, NativeSyntheticEvent } from "./react-native-gaps";

export interface LegendListRenderItemProps<Item> {
  readonly item: Item;
  readonly index: number;
  readonly extraData?: any;
}

export interface LegendListState {
  readonly scroll: number;
  readonly contentLength: number;
  readonly scrollLength: number;
  readonly isAtEnd: boolean;
}

export interface LegendListRef {
  getState(): LegendListState;
  scrollToOffset(options: { offset: number; animated?: boolean }): Promise<void>;
  scrollToIndex(options: { index: number; animated?: boolean }): Promise<void>;
  scrollToEnd(options?: { animated?: boolean }): Promise<void>;
}

type Part = ComponentType | ReactElement | null | undefined;

const draw = (part: Part): ReactNode => {
  if (!part) return null;
  if (isValidElement(part)) return part;
  const Component = part as ComponentType;
  return <Component />;
};

/** The parts of upstream's list that this app uses and that BakeNative's List can do. */
export interface LegendListProps<Item> {
  readonly data: ReadonlyArray<Item>;
  readonly renderItem: (props: LegendListRenderItemProps<Item>) => ReactNode;
  readonly keyExtractor?: (item: Item, index: number) => string;
  readonly extraData?: unknown;
  readonly estimatedItemSize?: number;
  readonly recycleItems?: boolean;
  readonly alignItemsAtEnd?: boolean;
  readonly maintainScrollAtEnd?: unknown;
  readonly ListHeaderComponent?: Part;
  readonly ListHeaderComponentStyle?: StyleProp<ViewStyle>;
  readonly ListFooterComponent?: Part;
  readonly ListEmptyComponent?: Part;
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onEndReached?: (info: { distanceFromEnd: number }) => void;
  readonly onEndReachedThreshold?: number;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly ref?: Ref<LegendListRef>;
}

// What List has no counterpart for is not in the props above, so its users do not compile yet:
// refreshControl, contentInset, onLoad, onLayout, maintainVisibleContentPosition,
// initialScrollOffset, itemLayoutAnimation, drag events and the horizontal axis.
export function LegendList<Item>(props: LegendListProps<Item>) {
  const list = useRef<ListHandle>(null);
  const scroll = useRef<ListScrollEvent>({
    scrollOffset: 0,
    contentHeight: 0,
    viewportHeight: 0,
    isAtEnd: false,
  });
  const askedAt = useRef(-1);
  const { data, extraData, keyExtractor, renderItem } = props;
  const header = Boolean(props.ListHeaderComponent);
  const footer = Boolean(props.ListFooterComponent);
  const empty = Boolean(props.ListEmptyComponent);
  // A new list of rows for a new `extraData`: the rows show it, but it is not in `data`.
  const rows = useMemo(
    () => listRows(data, { header, footer, empty }),
    [data, header, footer, empty, extraData],
  );

  useImperativeHandle(
    props.ref,
    () => ({
      getState: () => ({
        scroll: scroll.current.scrollOffset,
        contentLength: scroll.current.contentHeight,
        scrollLength: scroll.current.viewportHeight,
        isAtEnd: scroll.current.isAtEnd,
      }),
      async scrollToOffset(options) {
        list.current?.scrollToOffset(options);
      },
      async scrollToIndex({ index, animated }) {
        list.current?.scrollToIndex({ index: index + (header ? 1 : 0), animated });
      },
      async scrollToEnd(options) {
        list.current?.scrollToEnd(options);
      },
    }),
    [header],
  );

  const drawRow = ({ item: row }: { item: ListRow<Item> }) => {
    if (row.kind === "item") return renderItem({ item: row.item, index: row.index, extraData });
    if (row.kind === "header")
      return <View style={props.ListHeaderComponentStyle}>{draw(props.ListHeaderComponent)}</View>;
    return draw(row.kind === "footer" ? props.ListFooterComponent : props.ListEmptyComponent);
  };

  const onScroll = (event: ListScrollEvent) => {
    scroll.current = event;
    props.onScroll?.({
      nativeEvent: {
        contentOffset: { x: 0, y: event.scrollOffset },
        contentSize: { width: 0, height: event.contentHeight },
        layoutMeasurement: { width: 0, height: event.viewportHeight },
      },
    });
    // Once for each length of the data, as upstream's list does.
    if (!props.onEndReached || askedAt.current === data.length) return;
    if (!nearEnd(event, props.onEndReachedThreshold ?? 0.5)) return;
    askedAt.current = data.length;
    props.onEndReached({
      distanceFromEnd: event.contentHeight - event.viewportHeight - event.scrollOffset,
    });
  };

  return (
    <List
      ref={list}
      className={props.className}
      data={rows}
      estimatedItemHeight={props.estimatedItemSize ?? 100}
      keyExtractor={(row) =>
        row.kind === "item"
          ? `item:${keyExtractor?.(row.item, row.index) ?? row.index}`
          : row.kind
      }
      renderItem={drawRow}
      recycleItems={props.recycleItems}
      alignToEnd={props.alignItemsAtEnd}
      stickyToBottom={Boolean(props.maintainScrollAtEnd)}
      onScroll={onScroll}
      style={[{ flex: 1 }, props.contentContainerStyle, props.style]}
    />
  );
}

export const AnimatedLegendList = LegendList;
