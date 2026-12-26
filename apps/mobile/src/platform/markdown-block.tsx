// Adapted from BakeNative's registry module enriched-markdown 1.0.8 (markdown.portable.tsx),
// Apache-2.0. Draws one block of a Markdown document.
import { Image, Pressable, ScrollView, View } from "@bake-native/react";
import { memo, useEffect, useState, type ReactNode } from "react";

import {
  sameData,
  type AlertKind,
  type BlockNode,
  type ImageNode,
  type ListItemNode,
  type MarkdownBlock,
} from "./markdown-blocks";
import { isImageUrl, type LinkLook } from "./markdown-links";
import {
  pressImage,
  renderInline,
  StyledText,
  type InlineContext,
  type MarkdownActions,
} from "./markdown-text";
import type { MarkdownRenderers, MarkdownStyle, MarkdownTextStyle } from "./markdown-types";

export interface MarkdownBlockProps {
  readonly block: MarkdownBlock;
  /** Without `linkVariants`; `looks` has what they say about this block. */
  readonly style: MarkdownStyle;
  /** How each of `block.links` looks. */
  readonly looks: readonly LinkLook[];
  /** The space above, with the bottom margin of the block before. */
  readonly marginTop: number;
  /** The number of checkboxes before this block. */
  readonly firstTask: number;
  readonly direction: "ltr" | "rtl";
  readonly canToggleTasks: boolean;
  readonly resolvesImages: boolean;
  readonly renderers: MarkdownRenderers;
  readonly actions: MarkdownActions;
}

const NO_MARGINS = { top: 0, bottom: 0 };
const IMAGE_MARGIN = { marginTop: 0, marginBottom: 16 };
const IMAGE_HEIGHT = 200;
const BULLET_SIZE = 6;
/** How far a nested list lies behind the list around it. */
const LIST_INDENT = 24;
/** Widths in DM Sans, as a share of the font size: "99." and one more digit. */
const TWO_DIGITS = 1.454;
const DIGIT = 0.62;
const TABLE_CELL_MIN_WIDTH = 60;
/** The icons are GitHub's Octicons (MIT), as in upstream's library. */
const ALERTS: Record<
  AlertKind,
  { readonly title: string; readonly color: string; readonly icon: string }
> = {
  note: {
    title: "Note",
    color: "#0969DA",
    icon: "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
  },
  tip: {
    title: "Tip",
    color: "#1A7F37",
    icon: "M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z",
  },
  important: {
    title: "Important",
    color: "#8250DF",
    icon: "M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  },
  warning: {
    title: "Warning",
    color: "#9A6700",
    icon: "M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  },
  caution: {
    title: "Caution",
    color: "#CF222E",
    icon: "M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
  },
};

/** The `renderers` that this block asks, so that the others may change without it. */
function sameRenderers(node: BlockNode, a: MarkdownRenderers, b: MarkdownRenderers): boolean {
  if (node.kind === "codeBlock") return a.code === b.code;
  if (node.kind === "image") return a.image === b.image;
  if (node.kind === "blockquote" || node.kind === "list") {
    const children =
      node.kind === "blockquote" ? node.children : node.items.flatMap((item) => item.children);
    return children.every((child) => sameRenderers(child, a, b));
  }
  return true;
}

/** The margins that the style gives a block. */
export function blockMargins(
  node: BlockNode,
  style: MarkdownStyle,
): { top: number; bottom: number } {
  const own =
    node.kind === "heading"
      ? style[`h${node.level}`]
      : node.kind === "image"
        ? IMAGE_MARGIN
        : style[node.kind];
  return { top: own?.marginTop ?? 0, bottom: own?.marginBottom ?? 0 };
}

interface BlockContext extends InlineContext {
  readonly rtl: boolean;
  readonly renderers: MarkdownRenderers;
  readonly canToggleTasks: boolean;
  readonly resolvesImages: boolean;
  /** Counts the document's checkboxes while the block is drawn. */
  readonly nextTask: () => number;
}

/** Blocks inside a quote or a list item, which wear its text style. */
function renderChildren(
  children: readonly BlockNode[],
  text: MarkdownTextStyle | undefined,
  context: BlockContext,
  depth: number,
  item?: { readonly nestedIndent: number },
): ReactNode {
  let above = 0;
  return children.map((child, index) => {
    // A list owns its spacing: also with empty lines between them, its items stand close.
    const close = item && (child.kind === "paragraph" || child.kind === "list");
    // A quote inside a quote has no space of its own.
    const inner = !item && child.kind === "blockquote";
    const margins = close || inner ? NO_MARGINS : blockMargins(child, context.style);
    const marginTop = index === 0 && item ? 0 : above + margins.top;
    above = margins.bottom;
    const indent = child.kind === "list" ? item?.nestedIndent : undefined;
    return (
      <View
        key={index}
        style={{
          marginTop,
          marginLeft: context.rtl ? undefined : indent,
          marginRight: context.rtl ? indent : undefined,
        }}
      >
        {renderBlock(child, text, context, depth)}
      </View>
    );
  });
}

const checkboxSize = (style: MarkdownStyle) => Math.round((style.list?.fontSize ?? 14) * 0.9);

function Checkbox(props: {
  readonly item: ListItemNode;
  readonly index: number;
  readonly context: BlockContext;
}) {
  const { item, context } = props;
  const { list, taskList } = context.style;
  // The box ticks at once, and follows the text again as soon as that changes.
  const [pressed, setPressed] = useState<{ from: boolean; to: boolean } | null>(null);
  const written = item.checked === true;
  if (pressed && pressed.from !== written) setPressed(null);
  const checked = pressed?.from === written ? pressed.to : written;
  const size = checkboxSize(context.style);
  const borderWidth = Math.max(1, size * 0.09);
  const box = (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 3,
        borderStyle: "solid",
        borderWidth,
        borderColor: checked ? taskList?.checkedColor : taskList?.borderColor,
        backgroundColor: checked ? taskList?.checkedColor : "transparent",
      }}
    >
      {checked ? (
        <svg viewBox="0 0 100 100" width={size} height={size} style={{ margin: -borderWidth }}>
          <path
            d="M22 50 45 78 78 22"
            stroke="#FFFFFF"
            strokeWidth={Math.max(150 / size, 12)}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
      ) : null}
    </View>
  );
  const shared = {
    role: "checkbox",
    "aria-checked": checked,
    "aria-label": item.taskText,
    style: { height: list?.lineHeight, justifyContent: "center" },
  } as const;
  return context.canToggleTasks ? (
    <Pressable
      {...shared}
      onPress={() => {
        setPressed({ from: written, to: !checked });
        context.actions.pressTask({ index: props.index, checked: !checked, text: item.taskText });
      }}
    >
      {box}
    </Pressable>
  ) : (
    <View {...shared}>{box}</View>
  );
}

/** A function and not a component, so that `nextTask` counts in the order of the text. */
function renderListItem(
  item: ListItemNode,
  key: number,
  number: number | null,
  /** Of the longest number in the list, at least 2: all numbers end in one line. */
  digits: number,
  depth: number,
  context: BlockContext,
): ReactNode {
  const list = context.style.list;
  const fontSize = list?.fontSize ?? 14;
  // A bullet begins at the edge, and its centre ends the column.
  const column = number === null ? BULLET_SIZE / 2 : fontSize * TWO_DIGITS;
  const gap = Math.max(list?.gapWidth ?? 0, 4);
  let marker: ReactNode;
  let space = gap;
  let textStart = column + gap;
  if (item.checked !== null) {
    textStart = checkboxSize(context.style) + space;
    marker = <Checkbox item={item} index={context.nextTask()} context={context} />;
  } else if (number !== null)
    marker = (
      <StyledText
        style={{
          ...list,
          minWidth: column + fontSize * DIGIT * (digits - 2),
          textAlign: "right",
          color: list?.markerColor,
          fontWeight: "500",
        }}
      >
        {`${number}.`}
      </StyledText>
    );
  else {
    space = gap - BULLET_SIZE / 2;
    marker = (
      <View
        style={{
          height: list?.lineHeight,
          justifyContent: "center",
        }}
      >
        <View
          style={{
            width: BULLET_SIZE,
            height: BULLET_SIZE,
            borderRadius: depth < 2 ? BULLET_SIZE / 2 : 0,
            borderStyle: "solid",
            borderWidth: depth === 1 ? 1 : 0,
            borderColor: list?.bulletColor,
            backgroundColor: depth === 1 ? "transparent" : list?.bulletColor,
          }}
        />
      </View>
    );
  }
  const { checkedTextColor, checkedStrikethrough } = context.style.taskList ?? {};
  const text = item.checked && checkedTextColor ? { ...list, color: checkedTextColor } : list;
  const layout = { nestedIndent: LIST_INDENT - textStart };
  return (
    <View key={key} role="listitem" style={{ flexDirection: "row", columnGap: space }}>
      {marker}
      <View style={{ flex: 1, minWidth: 0 }}>
        {item.checked && checkedStrikethrough && item.children[0]?.kind === "paragraph" ? (
          <>
            <StyledText style={{ ...text, textDecorationLine: "line-through" }}>
              {renderInline(item.children[0].tokens, context)}
            </StyledText>
            {renderChildren(item.children.slice(1), text, context, depth + 1, layout)}
          </>
        ) : (
          renderChildren(item.children, text, context, depth + 1, layout)
        )}
      </View>
    </View>
  );
}

/** An image that `renderers.image` leaves to the document. */
function DocumentImage(props: { readonly image: ImageNode; readonly context: BlockContext }) {
  const { image, context } = props;
  const { actions, resolvesImages } = context;
  const own = isImageUrl(image.url) ? image.url : null;
  const [uri, setUri] = useState(resolvesImages ? null : own);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the app's asynchronous resolver for the image's address
  useEffect(() => {
    if (!resolvesImages) {
      setUri(own);
      return;
    }
    let current = true;
    void Promise.resolve(actions.resolveImage(image)).then(
      // The host's `Image` sends no headers, so a source that needs them stays its description.
      (source) => {
        if (current) setUri(source ? (source.headers ? null : source.uri) : own);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [actions, image, own, resolvesImages]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={image.altText || image.title}
      onPress={pressImage(image.url, actions)}
    >
      {uri ? (
        <Image
          source={uri}
          alt={image.altText}
          resizeMode="contain"
          style={{ width: "100%", height: IMAGE_HEIGHT, borderRadius: 8 }}
        />
      ) : (
        <StyledText style={context.style.blockquote}>{image.altText || image.url}</StyledText>
      )}
    </Pressable>
  );
}

function renderTable(node: Extract<BlockNode, { kind: "table" }>, context: BlockContext) {
  const table = context.style.table ?? {};
  const line = { borderColor: table.borderColor, borderStyle: "solid" } as const;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View
        role="table"
        // Each row starts in the first of 64 columns. The ones without cells have no width.
        className="grid w-max grid-cols-[repeat(64,fit-content(320px))]"
        style={{
          flexShrink: 0,
          overflow: "hidden",
          borderRadius: table.borderRadius,
          borderWidth: table.borderWidth,
          ...line,
        }}
      >
        {node.rows.flatMap((row, rowIndex) =>
          row.map((cell, column) => {
            const header = rowIndex === 0;
            const background =
              rowIndex % 2 === 0 ? "rowEvenBackgroundColor" : "rowOddBackgroundColor";
            return (
              <View
                key={`${rowIndex}:${column}`}
                role={header ? "columnheader" : "cell"}
                className={column === 0 ? "col-start-1" : undefined}
                style={{
                  minWidth: TABLE_CELL_MIN_WIDTH,
                  paddingHorizontal: table.cellPaddingHorizontal,
                  paddingVertical: table.cellPaddingVertical,
                  borderWidth: 0,
                  borderTopWidth: header ? 0 : table.borderWidth,
                  borderLeftWidth: column === 0 || context.rtl ? 0 : table.borderWidth,
                  borderRightWidth: column === 0 || !context.rtl ? 0 : table.borderWidth,
                  ...line,
                  backgroundColor: header ? table.headerBackgroundColor : table[background],
                }}
              >
                <StyledText
                  style={{
                    ...table,
                    textAlign: node.align[column] ?? undefined,
                    ...(header
                      ? {
                          color: table.headerTextColor ?? table.color,
                          fontFamily: table.headerFontFamily ?? table.fontFamily,
                          fontWeight: "bold",
                        }
                      : {}),
                  }}
                >
                  {renderInline(cell, context)}
                </StyledText>
              </View>
            );
          }),
        )}
      </View>
    </ScrollView>
  );
}

function renderQuote(
  node: Extract<BlockNode, { kind: "blockquote" }>,
  context: BlockContext,
  depth: number,
) {
  const { backgroundColor, ...quote } = context.style.blockquote ?? {};
  const alert = node.alert && ALERTS[node.alert];
  const fontSize = quote.fontSize ?? 14;
  const iconSize = Math.ceil(fontSize);
  return (
    <View
      style={{
        flexDirection: "row",
        backgroundColor: alert ? undefined : backgroundColor,
      }}
    >
      <View
        style={{ width: quote.borderWidth, backgroundColor: alert?.color ?? quote.borderColor }}
      />
      <View
        style={{
          flex: 1,
          minWidth: 0,
          paddingLeft: context.rtl ? undefined : quote.gapWidth,
          paddingRight: context.rtl ? quote.gapWidth : undefined,
        }}
      >
        {alert ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              columnGap: Math.round(iconSize * 0.4),
              height: Math.ceil(Math.max(iconSize, fontSize * 1.35)),
              marginBottom: Math.round(fontSize * 0.4),
            }}
          >
            <svg viewBox="0 0 16 16" width={iconSize} height={iconSize} aria-hidden>
              <path d={alert.icon} fill={alert.color} />
            </svg>
            <StyledText
              style={{
                fontFamily: quote.fontFamily,
                fontSize,
                color: alert.color,
                fontWeight: "bold",
              }}
            >
              {alert.title}
            </StyledText>
          </View>
        ) : null}
        {renderChildren(node.children, quote, context, depth)}
      </View>
    </View>
  );
}

function renderBlock(
  node: BlockNode,
  text: MarkdownTextStyle | undefined,
  context: BlockContext,
  depth: number,
): ReactNode {
  const { style, renderers } = context;
  switch (node.kind) {
    case "paragraph":
      return <StyledText style={text}>{renderInline(node.tokens, context)}</StyledText>;
    case "heading":
      return (
        <StyledText role="heading" aria-level={node.level} style={style[`h${node.level}`]}>
          {renderInline(node.tokens, context)}
        </StyledText>
      );
    case "codeBlock": {
      const { code, language } = node;
      const element = renderers.code?.({ code, language, isComplete: true });
      if (element) return element;
      const box = style.codeBlock;
      return (
        <ScrollView
          horizontal
          style={{
            backgroundColor: box?.backgroundColor,
            borderColor: box?.borderColor,
            borderRadius: box?.borderRadius,
            borderStyle: "solid",
            borderWidth: box?.borderWidth,
          }}
        >
          {/* As in the table: a line longer than the box scrolls and does not wrap. */}
          <View style={{ flexGrow: 1, flexShrink: 0 }}>
            <StyledText style={box}>{code}</StyledText>
          </View>
        </ScrollView>
      );
    }
    case "image":
      return (
        renderers.image?.({ url: node.url, altText: node.altText, title: node.title }) ?? (
          <DocumentImage image={node} context={context} />
        )
      );
    case "blockquote":
      return renderQuote(node, context, depth);
    case "list":
      return (
        <View role="list">
          {node.items.map((item, index) =>
            renderListItem(
              item,
              index,
              node.start === null ? null : node.start + index,
              Math.max(2, String((node.start ?? 0) + node.items.length - 1).length),
              depth,
              context,
            ),
          )}
        </View>
      );
    case "table":
      return renderTable(node, context);
    case "thematicBreak": {
      const { height, color } = style.thematicBreak ?? {};
      return <View role="separator" style={{ height: height ?? 1, backgroundColor: color }} />;
    }
  }
}

/** A function and not a component, so that every drawing counts its checkboxes from the start. */
function renderDocumentBlock(props: MarkdownBlockProps) {
  const { block, looks } = props;
  let task = props.firstTask;
  return renderBlock(
    block.node,
    props.style.paragraph,
    {
      rtl: props.direction === "rtl",
      style: props.style,
      actions: props.actions,
      renderers: props.renderers,
      canToggleTasks: props.canToggleTasks,
      resolvesImages: props.resolvesImages,
      lookOf: (link) => looks[block.links.indexOf(link)] ?? {},
      nextTask: () => task++,
    },
    0,
  );
}

/** Renders again only when something this block shows has changed. */
export const MarkdownBlockView = memo(
  function MarkdownBlockView(props: MarkdownBlockProps) {
    return (
      <View
        // `View` has no `dir`. Rows, bullets and quote bars turn with this class.
        className={props.direction === "rtl" ? "[direction:rtl]" : undefined}
        style={{ marginTop: props.marginTop }}
      >
        {renderDocumentBlock(props)}
      </View>
    );
  },
  (before, after) =>
    before.block === after.block &&
    before.style === after.style &&
    before.actions === after.actions &&
    before.marginTop === after.marginTop &&
    before.firstTask === after.firstTask &&
    before.direction === after.direction &&
    before.canToggleTasks === after.canToggleTasks &&
    before.resolvesImages === after.resolvesImages &&
    sameRenderers(after.block.node, before.renderers, after.renderers) &&
    sameData(before.looks, after.looks),
);
