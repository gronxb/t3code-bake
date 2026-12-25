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
const TABLE_CELL_MIN_WIDTH = 60;
const ALERTS: Record<AlertKind, { readonly title: string; readonly color: string }> = {
  note: { title: "Note", color: "#0969DA" },
  tip: { title: "Tip", color: "#1A7F37" },
  important: { title: "Important", color: "#8250DF" },
  warning: { title: "Warning", color: "#9A6700" },
  caution: { title: "Caution", color: "#CF222E" },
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
  item?: { readonly tight: boolean; readonly nestedIndent: number },
): ReactNode {
  let above = 0;
  return children.map((child, index) => {
    const close = item?.tight && (child.kind === "paragraph" || child.kind === "list");
    const margins = close ? NO_MARGINS : blockMargins(child, context.style);
    const marginTop = index === 0 ? 0 : above + margins.top;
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
  const markSize = size - 2 * borderWidth;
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
        <svg viewBox="0 0 12 12" width={markSize} height={markSize}>
          <path d="M2.5 6.2 5 8.7 9.5 3.6" stroke="#FFFFFF" strokeWidth={1.8} fill="none" />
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
  depth: number,
  context: BlockContext,
): ReactNode {
  const list = context.style.list;
  const fontSize = list?.fontSize ?? 14;
  // A number has room for two digits. A bullet begins at the edge, and its centre ends the column.
  const column = number === null ? BULLET_SIZE / 2 : Math.round(fontSize * 1.5);
  const gap = Math.max(list?.gapWidth ?? 0, 4);
  let marker: ReactNode;
  let space = gap;
  let textStart = column + gap;
  if (item.checked !== null) {
    space = 6;
    textStart = checkboxSize(context.style) + space;
    marker = <Checkbox item={item} index={context.nextTask()} context={context} />;
  } else if (number !== null)
    marker = (
      <StyledText
        style={{
          ...list,
          minWidth: column,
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
  const layout = { tight: item.tight, nestedIndent: LIST_INDENT - textStart };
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
  const quote = context.style.blockquote ?? {};
  const alert = node.alert && ALERTS[node.alert];
  return (
    <View style={{ flexDirection: "row", backgroundColor: quote.backgroundColor }}>
      <View
        style={{ width: quote.borderWidth, backgroundColor: alert?.color ?? quote.borderColor }}
      />
      <View style={{ flex: 1, minWidth: 0, paddingHorizontal: quote.gapWidth }}>
        {alert ? (
          <View style={{ marginBottom: Math.round((quote.fontSize ?? 14) * 0.4) }}>
            <StyledText style={{ ...quote, color: alert.color, fontWeight: "bold" }}>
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
