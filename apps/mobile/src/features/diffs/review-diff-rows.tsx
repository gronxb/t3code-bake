import { StyleSheet, type StyleProp, type TextStyle } from "@bake-native/react";
import { msg, useGT, useMessages } from "gt-react";
import { memo, useState, type ReactNode } from "react";

import { EdgeFade } from "../../components/ui/EdgeFade";
import { MOBILE_FONT_FAMILIES, MOBILE_MONO_FONT_FAMILIES } from "../../lib/fontFamilies";
import { GestureDetector, type AnyGesture } from "../../platform/gestures";
import { Platform } from "../../platform/host-platform";
import Animated, { useAnimatedStyle, type SharedValue } from "../../platform/reanimated";
import { Pressable, ScrollView, Text, View } from "../../platform/views";
import type {
  NativeReviewDiffRow as Row,
  NativeReviewDiffStyle,
  NativeReviewDiffTheme,
  NativeReviewDiffToken as Token,
} from "./nativeReviewDiffViewTypes";
import { codeLines, drawn, hunkText, pathText, type CodeFont } from "./review-diff-model";

export interface DiffActions {
  /** False while the finger that is lifted has moved the code sideways. */
  readonly pressed: () => boolean;
  readonly toggleFile: (row: Row) => void;
  readonly toggleViewed: (row: Row) => void;
  readonly toggleComment: (row: Row) => void;
  readonly pressNotice: (row: Row) => void;
  readonly pressLine: (row: Row, gesture: "tap" | "longPress") => void;
}

/** What all rows of one diff share. It keeps its identity while the diff is scrolled. */
export interface DiffSurface {
  readonly theme: NativeReviewDiffTheme;
  readonly style: Required<NativeReviewDiffStyle>;
  readonly font: CodeFont;
  /** The width that lines are broken at; null keeps each on one line. */
  readonly room: number | null;
  /** How wide a line may get. */
  readonly width: number;
  /** How far all code is moved to the left. */
  readonly side: SharedValue<number>;
  readonly pan: AnyGesture;
  readonly actions: DiffActions;
}

const WEIGHT = { regular: "400", medium: "500", semibold: "600", bold: "700" } as const;
const weight = (name: string) => WEIGHT[name as keyof typeof WEIGHT] ?? "400";
const uiFont = (style: DiffSurface["style"], size: number, name: string): TextStyle => {
  const bold = name === "semibold" || name === "bold";
  return {
    fontFamily: bold ? style.uiBoldFontFamily : style.uiFontFamily,
    // Android has the bold letters as a family of their own, which is weight 700.
    fontWeight: bold && Platform.OS === "android" ? "700" : weight(name),
    fontSize: size,
  };
};
/** UIKit's drawing has the thinnest line below a row, Android's has a whole point. */
const EDGE = Platform.OS === "android" ? 1 : StyleSheet.hairlineWidth;
const alpha = (color: string, part: number) =>
  `${color}${Math.round(part * 255)
    .toString(16)
    .padStart(2, "0")}`;

function Chevron(props: {
  readonly size: number;
  readonly color: string;
  readonly folded: boolean;
}) {
  const at = (part: number) => part * props.size;
  const points = props.folded
    ? `${at(0.4)},${at(0.28)} ${at(0.6)},${at(0.5)} ${at(0.4)},${at(0.72)}`
    : `${at(0.28)},${at(0.42)} ${at(0.5)},${at(0.62)} ${at(0.72)},${at(0.42)}`;
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${props.size} ${props.size}`}
      fill="none"
      stroke={props.color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={true}
    >
      <polyline points={points} />
    </svg>
  );
}

function FileIcon(props: { readonly row: Row; readonly theme: NativeReviewDiffTheme }) {
  const { changeType } = props.row;
  const { addText, deleteText, hunkText: other } = props.theme;
  const color = changeType === "new" ? addText : changeType === "deleted" ? deleteText : other;
  const moved =
    changeType === "renamed" || changeType === "rename-pure" || changeType === "rename-changed";
  return (
    <svg
      width={22}
      height={22}
      viewBox="0 0 22 22"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={true}
    >
      <rect x={1} y={1} width={20} height={20} rx={6} />
      {moved ? (
        <path d="M6.7 7L9.8 11L6.7 15M12.2 7L15.3 11L12.2 15" strokeWidth={1.8} />
      ) : (
        <circle cx={11} cy={11} r={3} fill={color} stroke="none" />
      )}
    </svg>
  );
}

function ViewedBox(props: { readonly checked: boolean; readonly theme: NativeReviewDiffTheme }) {
  const { checked, theme } = props;
  const color = checked ? theme.hunkText : theme.mutedText;
  return (
    <svg
      width={22}
      height={22}
      viewBox="0 0 22 22"
      fill="none"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={true}
    >
      <rect x={1} y={1} width={20} height={20} rx={6} fill={checked ? color : "none"} />
      {checked ? <path d="M6.6 11L9.8 15L16 7" stroke={theme.background} strokeWidth={2} /> : null}
    </svg>
  );
}

/** A path that is moved sideways when it is longer than its place; it fades where it goes on. */
function FilePath(props: {
  readonly text: string;
  readonly color: string;
  readonly behind: string;
  readonly font: TextStyle;
}) {
  const [view, setView] = useState({ width: 0, content: 0, offset: 0 });
  const over = view.content - view.width;
  const fade = (side: "left" | "right") => (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        [side]: 0,
        width: Math.min(28, view.width / 3),
      }}
    >
      <EdgeFade to={side} color={props.behind} />
    </View>
  );
  return (
    <View
      style={{ flex: 1, minWidth: 24, height: 20 }}
      onLayout={({ nativeEvent }) => {
        const { width } = nativeEvent.layout;
        setView((current) => ({ ...current, width }));
      }}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEnabled={over > 0.5}
        onScroll={({ nativeEvent }) => {
          const offset = nativeEvent.contentOffset.x;
          setView((current) => ({ ...current, offset }));
        }}
        style={{ flex: 1 }}
      >
        <View
          onLayout={({ nativeEvent }) => {
            const content = nativeEvent.layout.width;
            setView((current) => ({ ...current, content }));
          }}
        >
          <Text style={{ ...props.font, color: props.color, lineHeight: 20, whiteSpace: "pre" }}>
            {props.text}
          </Text>
        </View>
      </ScrollView>
      {over > 0.5 && view.offset > 0.5 ? fade("left") : null}
      {over - view.offset > 0.5 ? fade("right") : null}
    </View>
  );
}

const count = (value: number | undefined, sign: string) =>
  value ? `${sign}${value.toLocaleString("en-US")}` : null;

export const FileHeader = memo(function FileHeader(props: {
  readonly surface: DiffSurface;
  readonly row: Row;
  readonly folded: boolean;
  readonly viewed: boolean;
}) {
  const gt = useGT();
  const { surface, row, folded, viewed } = props;
  const { theme, style, actions } = surface;
  const counts = uiFont(style, style.fileHeaderMetaFontSize, style.fileHeaderMetaFontWeight);
  const added = count(row.additions, "+");
  const removed = count(row.deletions, "\u2212");
  const path = pathText(row);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={path}
      aria-expanded={!folded}
      onPress={() => actions.toggleFile(row)}
      style={{
        height: style.fileHeaderHeight,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: theme.headerBackground,
        borderBottomWidth: EDGE,
        borderBottomColor: theme.border,
        paddingLeft: style.fileHeaderHorizontalPadding,
      }}
    >
      <Chevron size={20} color={theme.mutedText} folded={folded} />
      <View style={{ marginLeft: 7, marginRight: 9 }}>
        <FileIcon row={row} theme={theme} />
      </View>
      <FilePath
        text={path}
        color={theme.text}
        behind={theme.headerBackground}
        font={uiFont(style, style.fileHeaderFontSize, style.fileHeaderFontWeight)}
      />
      <View style={{ flexDirection: "row", gap: 4, marginLeft: 12 }}>
        {added ? <Text style={{ ...counts, color: theme.addText }}>{added}</Text> : null}
        {removed ? <Text style={{ ...counts, color: theme.deleteText }}>{removed}</Text> : null}
      </View>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={gt`Viewed`}
        aria-checked={viewed}
        onPress={() => actions.toggleViewed(row)}
        style={{
          alignSelf: "stretch",
          justifyContent: "center",
          paddingLeft: 9,
          paddingRight: style.fileHeaderHorizontalPadding - 1,
        }}
      >
        <ViewedBox checked={viewed} theme={theme} />
      </Pressable>
    </Pressable>
  );
});

/** What moves sideways with the code of all other rows. */
function MovedCode(props: { readonly surface: DiffSurface; readonly children: ReactNode }) {
  const { side, style, width } = props.surface;
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: -side.value }] }));
  return (
    <View style={{ flex: 1, alignSelf: "stretch", overflow: "hidden" }}>
      <Animated.View
        style={[{ position: "absolute", top: 0, left: style.codePadding, width }, moved]}
      >
        {props.children}
      </Animated.View>
    </View>
  );
}

/**
 * Android's drawing asks for `monospace-medium`, a family no Android has, and so gets the system's
 * own letters. A bundled code font has one face for every weight.
 */
const hunkFont = (style: DiffSurface["style"]): TextStyle => {
  if (Platform.OS !== "android")
    return { fontFamily: style.codeFontFamily, fontWeight: weight(style.hunkFontWeight) };
  const system = style.codeFontFamily === MOBILE_MONO_FONT_FAMILIES.system;
  return {
    fontFamily: system ? MOBILE_FONT_FAMILIES.system.regular : style.codeFontFamily,
    fontWeight: "400",
  };
};

function HunkRow({ surface, row }: { readonly surface: DiffSurface; readonly row: Row }) {
  const { theme, style } = surface;
  return (
    <GestureDetector gesture={surface.pan}>
      <View
        style={{
          height: style.rowHeight,
          paddingLeft: style.changeBarWidth + style.gutterWidth,
          backgroundColor: theme.hunkBackground,
        }}
      >
        <MovedCode surface={surface}>
          <Text
            style={{
              ...hunkFont(style),
              color: theme.hunkText,
              fontSize: style.hunkFontSize,
              lineHeight: style.rowHeight,
              whiteSpace: "pre",
            }}
          >
            {drawn(hunkText(row))}
          </Text>
        </MovedCode>
      </View>
    </GestureDetector>
  );
}

/** Every other pixel, as the original draws the bar of a deleted line. */
const stripes = (width: number, height: number) => {
  let path = "";
  for (let y = 0; y < height; y += 2) path += `M0 ${y}H${width}V${y + 1}H0Z`;
  return path;
};

function ChangeBar({ surface, row, height, selected }: LineProps & { readonly height: number }) {
  const { theme, style } = surface;
  const width = style.changeBarWidth;
  const color = selected
    ? alpha(theme.hunkText, 242 / 255)
    : row.change === "add"
      ? theme.addBar
      : "transparent";
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        bottom: 0,
        width: selected ? Math.max(4, width) : width,
        backgroundColor: color,
      }}
    >
      {row.change === "delete" && !selected && width > 0 ? (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden={true}>
          <path d={stripes(width, height)} fill={theme.deleteBar} />
        </svg>
      ) : null}
    </View>
  );
}

interface LineProps {
  readonly surface: DiffSurface;
  readonly row: Row;
  readonly selected: boolean;
}

function LineRow({
  tokens,
  ...props
}: LineProps & { readonly tokens: ReadonlyArray<Token> | undefined }) {
  const { surface, row } = props;
  const { theme, style, font, actions } = surface;
  const lines = codeLines(row, tokens, font, surface.room);
  const added = row.change === "add";
  const deleted = row.change === "delete";
  const height = style.rowHeight + (lines.length - 1) * font.lineHeight;
  const number = row.newLineNumber ?? row.oldLineNumber;
  const code: StyleProp<TextStyle> = {
    color: theme.text,
    fontFamily: style.codeFontFamily,
    fontSize: style.codeFontSize,
    fontWeight: weight(style.codeFontWeight),
    whiteSpace: "pre",
  };
  return (
    <GestureDetector gesture={surface.pan}>
      <Pressable
        onPress={() => {
          if (actions.pressed()) actions.pressLine(row, "tap");
        }}
        onLongPress={() => {
          if (actions.pressed()) actions.pressLine(row, "longPress");
        }}
        style={{
          height,
          flexDirection: "row",
          backgroundColor: added
            ? theme.addBackground
            : deleted
              ? theme.deleteBackground
              : theme.background,
        }}
      >
        <ChangeBar {...props} height={height} />
        <Text
          style={{
            width: style.changeBarWidth + style.gutterWidth,
            paddingRight: style.codePadding,
            textAlign: "right",
            color: added ? theme.addText : deleted ? theme.deleteText : theme.mutedText,
            fontFamily: style.codeFontFamily,
            fontSize: style.lineNumberFontSize,
            fontWeight: weight(style.lineNumberFontWeight),
            lineHeight: style.rowHeight,
          }}
        >
          {number ?? ""}
        </Text>
        <MovedCode surface={surface}>
          {lines.map(({ pieces, marks }, index) => {
            const lineHeight = index === 0 ? style.rowHeight : font.lineHeight;
            return (
              // oxlint-disable-next-line react/no-array-index-key -- the lines of one row have only their place
              <View key={index} style={{ height: lineHeight }}>
                {marks.map((mark) => (
                  <View
                    key={mark.left}
                    style={{
                      position: "absolute",
                      top: (lineHeight - font.lineHeight) / 2,
                      height: font.lineHeight,
                      left: mark.left,
                      width: mark.width,
                      borderRadius: 3,
                      backgroundColor: alpha(added ? theme.addBar : theme.deleteBar, 71 / 255),
                    }}
                  />
                ))}
                <Text style={[code, { lineHeight }]}>
                  {pieces.map((piece, at) => (
                    <Text
                      // oxlint-disable-next-line react/no-array-index-key -- a piece has only its place
                      key={at}
                      style={{
                        color: piece.note ? theme.warningText : (piece.color ?? theme.text),
                        ...(piece.note ? { backgroundColor: theme.warningBackground } : null),
                        ...(piece.fontStyle & 1 ? { fontStyle: "italic" } : null),
                        ...(piece.fontStyle & 2 ? { fontWeight: "700" } : null),
                        ...(piece.fontStyle & 4 ? { textDecorationLine: "underline" } : null),
                      }}
                    >
                      {piece.text}
                    </Text>
                  ))}
                </Text>
              </View>
            );
          })}
        </MovedCode>
      </Pressable>
    </GestureDetector>
  );
}

function NoticeRow(props: {
  readonly surface: DiffSurface;
  readonly row: Row;
  readonly height: number;
}) {
  const { surface, row, height } = props;
  const { theme, style, actions } = surface;
  const warning = row.tone === "warning";
  const color = warning ? theme.warningText : theme.mutedText;
  return (
    <Pressable
      accessibilityRole={row.actionable ? "button" : undefined}
      disabled={!row.actionable}
      onPress={() => actions.pressNotice(row)}
      style={{
        height,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingLeft: style.fileHeaderHorizontalPadding + 2,
        paddingRight: style.fileHeaderHorizontalPadding,
        backgroundColor: warning ? theme.warningBackground : theme.background,
        borderBottomWidth: EDGE,
        borderBottomColor: Platform.OS === "android" ? theme.border : alpha(theme.border, 0.65),
      }}
    >
      <svg
        width={16}
        height={16}
        viewBox="0 0 16 16"
        fill="none"
        stroke={color}
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={true}
      >
        <circle cx={8} cy={8} r={7} />
        <path d="M8 4.8V9.3" />
        <circle cx={8} cy={12.2} r={1} fill={color} stroke="none" />
      </svg>
      <Text
        numberOfLines={1}
        style={{
          ...uiFont(style, style.fileHeaderSubtextFontSize, style.fileHeaderSubtextFontWeight),
          flex: 1,
          color,
        }}
      >
        {row.text}
      </Text>
    </Pressable>
  );
}

function CommentRow(props: {
  readonly surface: DiffSurface;
  readonly row: Row;
  readonly height: number;
  readonly folded: boolean;
}) {
  const messages = useMessages();
  const { surface, row, height, folded } = props;
  const { theme, style, actions } = surface;
  const font = uiFont(style, style.fileHeaderSubtextFontSize, style.fileHeaderSubtextFontWeight);
  const text = row.commentText?.trim();
  return (
    <View
      style={{
        height,
        paddingVertical: 5,
        paddingHorizontal: 8,
        backgroundColor: theme.background,
      }}
    >
      <Pressable
        accessibilityRole="button"
        aria-expanded={!folded}
        onPress={() => actions.toggleComment(row)}
        style={{
          flex: 1,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: alpha(theme.border, 217 / 255),
          backgroundColor: theme.headerBackground,
        }}
      >
        <View
          style={{ flexDirection: "row", gap: 10, paddingTop: 10, paddingLeft: 9, paddingRight: 9 }}
        >
          <Chevron size={16} color={theme.mutedText} folded={folded} />
          <Text
            numberOfLines={1}
            style={{ ...font, flex: 1, color: theme.mutedText, lineHeight: 16 }}
          >
            {messages(msg("Comment on {range}"), { range: row.commentRangeLabel || "line" })}
          </Text>
        </View>
        {folded ? null : (
          <Text
            numberOfLines={Platform.OS === "android" ? 1 : 3}
            style={{
              ...font,
              position: "absolute",
              top: 45,
              left: 17,
              right: 17,
              color: theme.text,
              lineHeight: 16,
            }}
          >
            {text || messages(msg("Comment"))}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

export interface DiffRowProps {
  readonly surface: DiffSurface;
  readonly row: Row;
  readonly height: number;
  readonly tokens: ReadonlyArray<Token> | undefined;
  readonly selected: boolean;
  readonly viewed: boolean;
  /** The row is folded: a file's rows are hidden, a comment's text is. */
  readonly folded: boolean;
}

export const DiffRow = memo(function DiffRow(props: DiffRowProps) {
  switch (props.row.kind) {
    case "file":
      return <FileHeader {...props} />;
    case "hunk":
      return <HunkRow {...props} />;
    case "notice":
      return <NoticeRow {...props} />;
    case "comment":
      return <CommentRow {...props} />;
    default:
      return <LineRow {...props} />;
  }
});
