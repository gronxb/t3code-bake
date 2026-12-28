import {
  List,
  useWindowDimensions,
  type ListHandle,
  type ScrollViewHandle,
  type ListScrollEvent,
} from "@bake-native/react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Gesture } from "../../platform/gestures";
import type { NativeSyntheticEvent } from "../../platform/react-native-gaps";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "../../platform/reanimated";
import { RowGeometry } from "../../platform/row-geometry";
import { ScrollView, Text, View } from "../../platform/views";
import type {
  NativeReviewDiffRow as Row,
  NativeReviewDiffStyle,
  NativeReviewDiffTheme,
  NativeReviewDiffToken as Token,
  NativeReviewDiffViewProps,
} from "./nativeReviewDiffViewTypes";
import {
  contentWidth,
  fileIdOf,
  layoutDiff,
  stickyHeader,
  visibleDiffRows,
  type CodeFont,
  type DiffItem,
} from "./review-diff-model";
import { DiffRow, FileHeader, type DiffActions, type DiffSurface } from "./review-diff-rows";

type Tokens = Readonly<Record<string, ReadonlyArray<Token>>>;
interface TokenPatch {
  readonly resetKey?: string;
  readonly chunkIndex?: number;
  readonly tokensByRowId?: Tokens;
}
type ListRow = DiffItem | "top" | "bottom";

const STYLE: Required<NativeReviewDiffStyle> = {
  rowHeight: 22,
  contentWidth: 0,
  changeBarWidth: 4,
  gutterWidth: 46,
  codePadding: 7,
  textVerticalInset: 0,
  fileHeaderHeight: 56,
  fileHeaderHorizontalMargin: 8,
  fileHeaderVerticalMargin: 6,
  fileHeaderCornerRadius: 10,
  fileHeaderHorizontalPadding: 10,
  fileHeaderPathRightPadding: 0,
  fileHeaderCountColumnWidth: 0,
  fileHeaderCountGap: 4,
  codeFontFamily: "monospace",
  uiFontFamily: "system-ui",
  uiBoldFontFamily: "system-ui",
  codeFontSize: 11,
  codeFontWeight: "regular",
  lineNumberFontSize: 10,
  lineNumberFontWeight: "regular",
  hunkFontSize: 11,
  hunkFontWeight: "medium",
  fileHeaderFontSize: 11,
  fileHeaderFontWeight: "semibold",
  fileHeaderMetaFontSize: 10,
  fileHeaderMetaFontWeight: "semibold",
  fileHeaderSubtextFontSize: 11,
  fileHeaderSubtextFontWeight: "medium",
  fileHeaderStatusFontSize: 9,
  fileHeaderStatusFontWeight: "bold",
};
// `List` takes only a number written in the source: the height of a line at the usual font size.
const ESTIMATE = 22;
const MEASURED = 100;
/** A small part of a diff, as in a chat's comment, is drawn whole. */
const SMALL = 200;

const eventOf = <T,>(nativeEvent: T): NativeSyntheticEvent<T> => ({ nativeEvent });

function useParsed<T>(json: string | undefined, fallback: T): T {
  return useMemo(() => (json ? (JSON.parse(json) as T) : fallback), [json, fallback]);
}
const NONE: ReadonlyArray<string> = [];
const NO_ROWS: ReadonlyArray<Row> = [];
const NO_TOKENS: Tokens = {};
const NO_THEME = {} as NativeReviewDiffTheme;
const NO_STYLE: NativeReviewDiffStyle & { wordWrap?: boolean } = {};
const useIds = (json: string | undefined): ReadonlySet<string> => {
  const ids = useParsed(json, NONE);
  return useMemo(() => new Set(ids), [ids]);
};

/** The tokens that arrived for `resetKey`, a few rows at a time. */
function useTokens(props: NativeReviewDiffViewProps) {
  const { tokensJson, tokensPatchJson, tokensResetKey = "", onDebug } = props;
  const all = useParsed(tokensJson, NO_TOKENS);
  const patch = useMemo(
    () => (tokensPatchJson === undefined ? null : (JSON.parse(tokensPatchJson) as TokenPatch)),
    [tokensPatchJson],
  );
  const [patched, setPatched] = useState({
    key: tokensResetKey,
    tokens: NO_TOKENS,
    json: undefined as string | undefined,
  });
  if (patched.json !== tokensPatchJson || patched.key !== tokensResetKey) {
    const previous = patched.key === tokensResetKey ? patched.tokens : NO_TOKENS;
    const accepted = patch && (patch.resetKey ?? "") === tokensResetKey;
    setPatched({
      key: tokensResetKey,
      json: tokensPatchJson,
      tokens: accepted ? { ...previous, ...patch.tokensByRowId } : previous,
    });
  }
  const acknowledge = useEffectEvent((value: TokenPatch) => {
    const { resetKey = "", chunkIndex } = value;
    if (chunkIndex === undefined) return;
    const message = resetKey === tokensResetKey ? "tokens-patch-delivered" : "tokens-patch-failed";
    onDebug?.(eventOf({ message, resetKey, chunkIndex }));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sender waits for a reply to each committed patch
  useEffect(() => {
    if (patch) acknowledge(patch);
  }, [patch]);
  const rows = patched.key === tokensResetKey ? patched.tokens : NO_TOKENS;
  return (id: string) => rows[id] ?? all[id];
}

function useCodeFont(style: Required<NativeReviewDiffStyle>) {
  const { codeFontFamily, codeFontSize } = style;
  const [letter, setLetter] = useState({ font: "", width: 0 });
  const name = `${codeFontFamily}:${codeFontSize}`;
  // Until the font is measured, the usual width of a letter in a code font.
  const width = letter.font === name && letter.width > 0 ? letter.width : codeFontSize * 0.6;
  const font = useMemo<CodeFont>(
    () => ({ letter: width, wide: codeFontSize, lineHeight: Math.ceil(codeFontSize * 1.32) }),
    [codeFontSize, width],
  );
  const ruler = (
    <View
      aria-hidden={true}
      pointerEvents="none"
      style={{
        position: "absolute",
        width: codeFontSize * MEASURED,
      }}
    >
      <View
        key={name}
        onLayout={({ nativeEvent }) => {
          const measured = nativeEvent.layout.width / MEASURED;
          setLetter((current) =>
            current.font === name && current.width === measured
              ? current
              : { font: name, width: measured },
          );
        }}
        style={{ alignSelf: "flex-start" }}
      >
        <Text
          style={{
            fontFamily: codeFontFamily,
            fontSize: codeFontSize,
            whiteSpace: "pre",
            opacity: 0,
          }}
        >
          {"M".repeat(MEASURED)}
        </Text>
      </View>
    </View>
  );
  return { font, ruler };
}

/** Code that a finger moves sideways: all rows together, and on for a moment when it is let go. */
function useSideways(farthest: number) {
  const side = useSharedValue(0);
  const limit = useSharedValue(farthest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the gesture reads the limit outside of a render
  useLayoutEffect(() => {
    limit.set(farthest);
    if (side.value > farthest) {
      side.stop();
      side.set(farthest);
    }
  }, [farthest, limit, side]);
  const from = useSharedValue(0);
  const sideways = useSharedValue(false);
  const pan = useMemo(() => {
    const within = (to: number) => Math.min(Math.max(to, 0), limit.value);
    const createPan = Gesture.Pan;
    return createPan()
      .activeOffsetX([-10, 10])
      .failOffsetY([-10, 10])
      .onBegin(() => {
        side.stop();
        from.set(side.value);
        sideways.set(false);
      })
      .onUpdate(({ translationX }) => {
        sideways.set(true);
        side.set(within(from.value - translationX));
      })
      .onEnd(({ velocityX, canceled }) => {
        if (canceled || Math.abs(velocityX) < 50) return;
        // The start of this curve is as fast as the finger was.
        const to = within(side.value - velocityX * 0.2);
        side.set(withTiming(to, { duration: 600, easing: Easing.out(Easing.cubic) }));
      });
  }, [from, limit, side, sideways]);
  const wheel = (event: { deltaX: number; deltaY: number; shiftKey: boolean }) => {
    const by = event.deltaX || (event.shiftKey ? event.deltaY : 0);
    if (Math.abs(by) <= Math.abs(event.shiftKey ? 0 : event.deltaY)) return;
    side.stop();
    side.set(Math.min(Math.max(side.value + by, 0), limit.value));
  };
  const pressed = useCallback(() => !sideways.value, [sideways]);
  return { side, pan, wheel, pressed };
}

function SidewaysBar(props: {
  readonly side: SharedValue<number>;
  readonly view: number;
  readonly content: number;
  readonly color: string;
}) {
  const { side, view, content, color } = props;
  const width = Math.max(24, (view * view) / content);
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateX: ((view - width) * side.value) / (content - view) }],
  }));
  return (
    <Animated.View
      style={[
        {
          position: "absolute",
          left: 0,
          bottom: 0,
          width,
          height: 2,
          pointerEvents: "none",
          backgroundColor: `${color}6e`,
        },
        moved,
      ]}
    />
  );
}

/**
 * The diff with its colors, drawn as `modules/t3-review-diff` draws it. The rows are a list of the
 * host. The code of all rows moves sideways together, while the line numbers stay.
 */
export function ReviewDiffSurface(props: NativeReviewDiffViewProps) {
  const { contentInsetTop: insetTop = 0, contentInsetBottom: insetBottom = 0, onDebug } = props;
  const rows = useParsed(props.rowsJson, NO_ROWS);
  const theme = useParsed(props.themeJson, NO_THEME);
  const given = useParsed(props.styleJson, NO_STYLE);
  const foldedFiles = useIds(props.collapsedFileIdsJson);
  const viewedFiles = useIds(props.viewedFileIdsJson);
  const selectedRows = useIds(props.selectedRowIdsJson);
  const foldedComments = useIds(props.collapsedCommentIdsJson);
  const tokensOf = useTokens(props);
  const style = useMemo(() => ({ ...STYLE, ...given }), [given]);
  const { font, ruler } = useCodeFont(style);

  const window = useWindowDimensions();
  const [view, setView] = useState({ width: 0, height: 0 });
  const viewWidth = view.width || window.width;
  const codeStart = style.changeBarWidth + style.gutterWidth;
  const room = given.wordWrap ? viewWidth - codeStart - style.codePadding * 2 : null;
  const layout = useMemo(
    () => layoutDiff({ rows, foldedFiles, foldedComments, style, font, room }),
    [rows, foldedFiles, foldedComments, style, font, room],
  );
  const { items, tops } = layout;
  const rowIds = useMemo(() => items.map(({ row }) => row.id), [items]);
  const widest = useMemo(
    () => contentWidth(items, { codeStart, codePadding: style.codePadding }, font),
    [items, codeStart, style.codePadding, font],
  );
  const farthest = room === null ? Math.max(0, widest - viewWidth) : 0;
  const { side, pan, wheel, pressed } = useSideways(farthest);

  const latest = useRef(props);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the rows keep one set of handlers, which call the newest ones
  useLayoutEffect(() => {
    latest.current = props;
  });
  const actions = useMemo<DiffActions>(
    () => ({
      pressed,
      toggleFile: (row) => latest.current.onToggleFile?.(eventOf({ fileId: fileIdOf(row) })),
      toggleViewed: (row) =>
        latest.current.onToggleViewedFile?.(eventOf({ fileId: fileIdOf(row) })),
      toggleComment: (row) => latest.current.onToggleComment?.(eventOf({ commentId: row.id })),
      pressNotice: (row) =>
        latest.current.onPressNotice?.(eventOf({ rowId: row.id, fileId: fileIdOf(row) })),
      pressLine: (row, gesture) =>
        latest.current.onPressLine?.(
          eventOf({
            rowId: row.id,
            fileId: fileIdOf(row),
            gesture,
            ...(row.oldLineNumber == null ? null : { oldLineNumber: row.oldLineNumber }),
            ...(row.newLineNumber == null ? null : { newLineNumber: row.newLineNumber }),
            ...(row.change === undefined ? null : { change: row.change }),
          }),
        ),
    }),
    [pressed],
  );
  const codeRoom = Math.max(widest, viewWidth) - codeStart;
  const surface = useMemo<DiffSurface>(
    () => ({ theme, style, font, room, width: codeRoom, side, pan, actions }),
    [theme, style, font, room, codeRoom, side, pan, actions],
  );

  const list = useRef<ListHandle>(null);
  const shortFile = useRef<ScrollViewHandle>(null);
  const [geometry] = useState(() => new RowGeometry(ESTIMATE));
  const offset = useRef(0);
  const push = useSharedValue(0);
  const [stuck, setStuck] = useState<number | null>(null);
  const seen = useRef<{ rows: unknown; range: string; file: string | null }>({
    rows: null,
    range: "",
    file: null,
  });

  const { contentResetKey = "" } = props;
  const pinned = useRef<{ key: string; fileId: string; folded: ReadonlySet<string> } | null>(null);
  const look = useEffectEvent((toolbar = insetTop) => {
    const top = offset.current;
    const sticky = stickyHeader(layout, (item) => geometry.positionAt(item) ?? 0, top);
    const fileIdAtTop = sticky ? fileIdOf(items[sticky.item]!.row) : null;
    if (!fileIdAtTop || foldedFiles.has(fileIdAtTop)) pinned.current = null;
    else if (
      pinned.current?.fileId !== fileIdAtTop ||
      pinned.current.key !== contentResetKey ||
      pinned.current.folded !== foldedFiles
    ) {
      pinned.current = { key: contentResetKey, fileId: fileIdAtTop, folded: foldedFiles };
    }
    push.set(sticky?.push ?? 0);
    setStuck(sticky?.item ?? null);
    if (items.length === 0 || view.height === 0) return;
    if (seen.current.rows !== rows) seen.current = { rows, range: "", file: null };
    const { start, end } = visibleDiffRows(geometry, top, toolbar, view.height);
    const [firstRowIndex, lastRowIndex] = [items[start]!.index, items[end]!.index];
    const range = `${firstRowIndex}:${lastRowIndex}`;
    if (range !== seen.current.range) {
      seen.current.range = range;
      const message = "visible-range";
      onDebug?.(eventOf({ message, firstRowIndex, lastRowIndex, totalRows: rows.length }));
    }
    const fileId = fileIdOf(items[start]!.row);
    if (fileId !== seen.current.file) {
      seen.current.file = fileId;
      props.onVisibleFileChange?.(eventOf({ fileId }));
    }
  });

  const toItem = (item: number, animated: boolean) => {
    if (insetTop === 0) {
      list.current?.scrollToIndex({ index: item + 1, animated });
      return;
    }
    // The list's leading spacer matches the toolbar. Go straight to the content offset:
    // a second command could read the old scroll position before the host replies.
    const target = geometry.positionAt(item);
    if (target !== undefined) list.current?.scrollToOffset({ offset: target, animated });
  };
  const toFile = async (fileId: string, animated: boolean) => {
    const item = items.findIndex(({ row }) => row.kind === "file" && fileIdOf(row) === fileId);
    if (item >= 0) toItem(item, animated);
  };
  const toTop = (animated: boolean) => {
    if (shortFile.current) shortFile.current.scrollTo({ y: 0, animated });
    else list.current?.scrollToOffset({ offset: 0, animated });
  };
  const [requested, setRequested] = useState<{
    key: string;
    fileId: string;
    animated: boolean;
  } | null>(null);
  const applied = useRef<typeof requested>(null);
  useImperativeHandle(props.nativeViewRef, () => ({
    scrollToFile: async (fileId, animated = true) => {
      // The navigator expands the file in this same turn. The folded list can clamp
      // the jump to its old end before the new rows have reached the host.
      if (foldedFiles.has(fileId)) {
        setRequested({ key: contentResetKey, fileId, animated });
        return;
      }
      setRequested(null);
      await toFile(fileId, animated);
    },
    scrollToTop: async (animated = true) => {
      setRequested(null);
      toTop(animated);
    },
  }));

  const mounted = useEffectEvent(() => onDebug?.(eventOf({ message: "surface-content-mounted" })));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the owner once that this view has no tokens yet
  useEffect(() => mounted(), []);
  const decoded = useEffectEvent((key: string, count: number) =>
    onDebug?.(eventOf({ message: "rows-decoded", contentResetKey: key, rows: count })),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the owner waits for these rows before it jumps to one of them
  useEffect(() => decoded(contentResetKey, rows.length), [rows, contentResetKey]);

  const placed = useRef<{ key: string; line: number } | null>(null);
  const line = props.initialRowIndex ?? -1;
  const place = useEffectEvent(
    (height: number, key: string, targetLine: number, jump: typeof requested) => {
      // Consume the request in the next commit even if the file stayed folded.
      // Opening it later must not replay this selection.
      if (jump && applied.current !== jump) {
        applied.current = jump;
        if (jump.key === key) {
          placed.current = { key, line: targetLine };
          void toFile(jump.fileId, jump.animated);
          return;
        }
      }
      // A single fold can remove every visible row. Restore its pinned header before
      // reporting a range so the next file does not inherit the old scroll offset.
      const previous = pinned.current;
      if (
        previous?.key === key &&
        foldedFiles.has(previous.fileId) &&
        foldedFiles.size === previous.folded.size + 1 &&
        [...previous.folded].every((id) => foldedFiles.has(id))
      ) {
        const header = layout.headers.find(
          (index) => fileIdOf(items[index]!.row) === previous.fileId,
        );
        if (header !== undefined) {
          offset.current = geometry.positionAt(header) ?? 0;
          list.current?.scrollToOffset({ offset: offset.current, animated: false });
        }
      }
      if (height === 0 || items.length === 0) return;
      const sameContent = placed.current?.key === key;
      if (sameContent && placed.current?.line === targetLine) return;
      const first = placed.current === null;
      placed.current = { key, line: targetLine };
      const { initialFileId } = props;
      side.set(0);
      if (initialFileId) void toFile(initialFileId, false);
      else if (targetLine >= 0) {
        const found = items.findIndex(({ index }) => index >= targetLine);
        const item = found < 0 ? items.length - 1 : found;
        // Leave context above the line, matching the source reader's initial placement.
        const room = Math.max(0, height - insetTop - insetBottom - items[item]!.height);
        const y = shortFile.current ? tops[item]! : (geometry.positionAt(item) ?? 0);
        const target = Math.max(0, y - room * 0.3);
        if (shortFile.current) shortFile.current.scrollTo({ y: target, animated: false });
        else list.current?.scrollToOffset({ offset: target, animated: false });
      } else if (!first && !sameContent) toTop(false);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the places of the rows live beside React, as the host's scroll offset does
  useLayoutEffect(() => {
    geometry.setRows(rowIds);
    place(view.height, contentResetKey, line, requested);
    look(insetTop);
  }, [geometry, rowIds, view.height, insetTop, contentResetKey, line, requested]);
  const measured = useEffectEvent((contentHeight: number) =>
    onDebug?.(eventOf({ message: "metrics", contentHeight })),
  );
  const contentHeight = tops[items.length]!;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a view that is as high as its diff follows this
  useEffect(() => measured(contentHeight), [contentHeight]);

  const draw = ({ row, height }: DiffItem) => (
    <DiffRow
      key={row.id}
      surface={surface}
      row={row}
      height={height}
      tokens={tokensOf(row.id)}
      selected={selectedRows.has(row.id)}
      viewed={row.kind === "file" && viewedFiles.has(fileIdOf(row))}
      folded={
        row.kind === "file"
          ? foldedFiles.has(fileIdOf(row))
          : row.kind === "comment" && foldedComments.has(row.id)
      }
    />
  );
  const listRows = useMemo<ReadonlyArray<ListRow>>(() => ["top", ...items, "bottom"], [items]);
  const scrolls = props.scrollEnabled !== false;
  const small = !scrolls || (items.length <= SMALL && layout.headers.length === 0);
  const header = stuck === null ? undefined : items[stuck]?.row;
  const pushed = useAnimatedStyle(() => ({ transform: [{ translateY: push.value }] }));

  return (
    <View
      testID={props.testID}
      style={[{ backgroundColor: theme.background, overflow: "hidden" }, props.style]}
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        setView((current) =>
          current.width === width && current.height === height ? current : { width, height },
        );
      }}
      onWheel={(event) => wheel(event)}
    >
      {ruler}
      {small ? (
        scrolls ? (
          <ScrollView ref={shortFile} style={{ flex: 1 }}>
            <View style={{ paddingTop: insetTop, paddingBottom: insetBottom }}>
              {items.map(draw)}
            </View>
          </ScrollView>
        ) : (
          items.map(draw)
        )
      ) : (
        <List
          ref={list}
          data={listRows}
          estimatedItemHeight={22}
          keyExtractor={(item) => (typeof item === "string" ? item : `row:${item.row.id}`)}
          recycleItems={false}
          renderItem={({ item }) =>
            typeof item === "string" ? (
              <View style={{ height: item === "top" ? insetTop : insetBottom }} />
            ) : (
              <View
                onLayout={({ nativeEvent }) => {
                  const { height } = nativeEvent.layout;
                  if (height > 0 && geometry.setSize(item.row.id, height)) look();
                }}
              >
                {draw(item)}
              </View>
            )
          }
          onScroll={(event: ListScrollEvent) => {
            offset.current = event.scrollOffset;
            look();
          }}
          style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }}
        />
      )}
      {header && !small ? (
        <View
          style={{
            position: "absolute",
            top: insetTop,
            left: 0,
            right: 0,
            height: style.fileHeaderHeight,
            overflow: "hidden",
          }}
        >
          <Animated.View style={pushed}>
            <FileHeader
              surface={surface}
              row={header}
              folded={foldedFiles.has(fileIdOf(header))}
              viewed={viewedFiles.has(fileIdOf(header))}
            />
          </Animated.View>
        </View>
      ) : null}
      {farthest > 0 ? (
        <SidewaysBar side={side} view={viewWidth} content={widest} color={theme.mutedText} />
      ) : null}
    </View>
  );
}
