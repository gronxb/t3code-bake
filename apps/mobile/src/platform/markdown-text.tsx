// Adapted from BakeNative's registry module enriched-markdown 1.0.8 (markdown.portable.tsx),
// Apache-2.0. Draws the text of one Markdown block with nested `Text`.
import { Text, type TextProps, type TextStyle } from "@bake-native/react";
import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";

import { holdsOnlyText, type InlineNode, type LinkNode } from "./markdown-blocks";
import { isAppLink, type LinkLook } from "./markdown-links";
import type {
  MarkdownImageBlock,
  MarkdownImageSource,
  MarkdownStyle,
  MarkdownTextStyle,
  TaskListItemPressEvent,
} from "./markdown-types";

/** Calls the newest handlers of the document. The object itself never changes. */
export interface MarkdownActions {
  readonly pressLink: (url: string) => void;
  readonly longPressLink: (url: string) => boolean;
  readonly pressImage: (url: string) => void;
  readonly pressTask: (event: TaskListItemPressEvent) => void;
  readonly resolveImage: (
    image: MarkdownImageBlock,
  ) => Promise<MarkdownImageSource | undefined | null> | MarkdownImageSource | undefined | null;
}

export interface InlineContext {
  readonly style: MarkdownStyle;
  readonly actions: MarkdownActions;
  readonly lookOf: (link: LinkNode) => LinkLook;
}

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;

interface StyledTextProps extends Omit<TextProps, "style"> {
  readonly style:
    | (MarkdownTextStyle &
        Pick<TextStyle, "backgroundColor" | "minWidth" | "padding"> & {
          readonly textDecorationLine?: "none" | "underline" | "line-through";
        })
    | undefined;
}

/**
 * A `Text` in a style that is only known at run time. The build wants to read every property name
 * of a native style, so they are written out here. The margins of a block are not among them.
 */
export function StyledText({ style, ...props }: StyledTextProps) {
  return (
    <Text
      {...props}
      style={{
        color: style?.color,
        fontFamily: style?.fontFamily,
        fontSize: style?.fontSize,
        fontWeight: style?.fontWeight as TextStyle["fontWeight"],
        lineHeight: style?.lineHeight,
        textAlign: style?.textAlign,
        textDecorationLine: style?.textDecorationLine,
        backgroundColor: style?.backgroundColor,
        minWidth: style?.minWidth,
        padding: style?.padding,
      }}
    />
  );
}

/** The press of an image, which opens its URL as a link does. */
export function pressImage(url: string, actions: MarkdownActions): (() => void) | undefined {
  return isAppLink(url) ? () => actions.pressImage(url) : undefined;
}

function MarkdownLink(props: {
  readonly link: LinkNode;
  readonly context: InlineContext;
  readonly children: ReactNode;
}) {
  const { link, context } = props;
  const { actions } = context;
  const press = useRef({ timer: 0 as ReturnType<typeof setTimeout> | 0, x: 0, y: 0, held: false });
  const release = () => clearTimeout(press.current.timer);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link that is gone must not open its menu
  useEffect(() => () => clearTimeout(press.current.timer), []);
  const look = context.lookOf(link);
  const textDecorationLine = look.underline === false ? "none" : "underline";
  const handlers = {
    role: "link",
    onPress: () => {
      if (press.current.held) press.current.held = false;
      else actions.pressLink(link.url);
    },
    onPointerDown: ({ clientX, clientY }: PointerEvent) => {
      release();
      press.current = {
        x: clientX,
        y: clientY,
        held: false,
        timer: setTimeout(() => {
          press.current.held = actions.longPressLink(link.url);
        }, LONG_PRESS_MS),
      };
    },
    onPointerMove: ({ clientX, clientY }: PointerEvent) => {
      const { x, y } = press.current;
      if (Math.hypot(clientX - x, clientY - y) > LONG_PRESS_SLOP) release();
    },
    onPointerUp: release,
    onPointerCancel: release,
  };
  // The icons of `linkPillContent` and `inlineIcon` are missing: an `Image` between words would
  // end the line, because only `Text` can stand inside a `Text`.
  if (look.pill && holdsOnlyText(link.children)) {
    const { paddingHorizontal, paddingVertical, borderRadius, borderWidth, borderColor } =
      look.pill;
    const { fontSize, lineHeight } = context.style.paragraph ?? {};
    return (
      <Text
        {...handlers}
        className="inline-block"
        style={{
          color: look.color,
          fontFamily: look.fontFamily,
          backgroundColor: look.backgroundColor,
          textDecorationLine,
          fontSize,
          // The padding must not make the line higher than its neighbours.
          lineHeight: lineHeight && lineHeight - 2 * (paddingVertical + borderWidth),
          paddingHorizontal,
          paddingVertical,
          borderRadius,
          borderWidth,
          borderColor,
          borderStyle: "solid",
          whiteSpace: "nowrap",
        }}
      >
        {look.label ?? props.children}
      </Text>
    );
  }
  return (
    <StyledText
      {...handlers}
      style={{
        color: look.color,
        fontFamily: look.fontFamily,
        backgroundColor: look.backgroundColor,
        textDecorationLine,
      }}
    >
      {props.children}
    </StyledText>
  );
}

export function renderInline(
  nodes: readonly InlineNode[],
  context: InlineContext,
  insideLink = false,
): ReactNode {
  const { style, actions } = context;
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text":
        return node.text;
      case "code":
        return (
          <StyledText key={index} style={style.code}>
            {node.text}
          </StyledText>
        );
      case "strong":
        return (
          <StyledText key={index} style={style.strong}>
            {renderInline(node.children, context, insideLink)}
          </StyledText>
        );
      case "em":
        return (
          <Text key={index} style={{ fontStyle: "italic" }}>
            {renderInline(node.children, context, insideLink)}
          </Text>
        );
      case "strike":
        return (
          <Text key={index} style={{ textDecorationLine: "line-through" }}>
            {renderInline(node.children, context, insideLink)}
          </Text>
        );
      case "link":
        return (
          <MarkdownLink key={index} link={node} context={context}>
            {renderInline(node.children, context, true)}
          </MarkdownLink>
        );
      case "image":
        // An image between words shows its description, for the reason the icons are missing.
        return (
          <Text
            key={index}
            style={{ fontStyle: "italic" }}
            onPress={insideLink ? undefined : pressImage(node.url, actions)}
          >
            {node.altText || node.url}
          </Text>
        );
    }
  });
}
