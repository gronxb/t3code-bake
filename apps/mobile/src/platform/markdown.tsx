// Upstream's Markdown library over BakeNative's `Text` and `View`. The parts it builds on are
// adapted from BakeNative's registry module enriched-markdown 1.0.8, Apache-2.0.
import { View, type ViewStyle } from "@bake-native/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { blockMargins, MarkdownBlockView } from "./markdown-block";
import { createMarkdownParser, sameData } from "./markdown-blocks";
import { createLinkLooks } from "./markdown-links";
import type { MarkdownActions } from "./markdown-text";
import type {
  AccessibilityLabels,
  HighlightLayoutEvent,
  LinkPillContent,
  MarkdownImageOccurrence,
  MarkdownImageSource,
  MarkdownLinkOccurrence,
  MarkdownRenderers,
  MarkdownStyle,
  RenderedTextChangeEvent,
  SelectionCopyEvent,
  TaskListItemPressEvent,
  TextHighlight,
  TextPressEvent,
  TextSelectionMenuConfig,
} from "./markdown-types";

export type * from "./markdown-types";

/** Props of upstream's library that do nothing here yet. The app may pass them. */
interface MissingProps {
  // The engine cannot select a part of a text, so nothing opens a selection menu or copies one.
  readonly selectable?: boolean;
  readonly selectionColor?: string;
  readonly selectionHandleColor?: string;
  readonly selectionMenuConfig?: TextSelectionMenuConfig;
  readonly contextMenuItems?: ReadonlyArray<{
    readonly text: string;
    readonly icon?: string;
    readonly onPress: (event: { text: string; selection: { start: number; end: number } }) => void;
  }>;
  readonly copyLinksAs?: "markdown";
  readonly onSelectionCopy?: (event: SelectionCopyEvent) => void;
  // Highlights for read aloud, and the taps and texts they are placed by.
  readonly highlights?: ReadonlyArray<TextHighlight>;
  readonly onTextPress?: (event: TextPressEvent) => void;
  readonly onRenderedTextChange?: (event: RenderedTextChangeEvent) => void;
  readonly onHighlightLayout?: (event: HighlightLayoutEvent) => void;
  // iOS showed these on a long press of a link. `onLinkLongPress` works on every platform.
  readonly linkContextMenuItems?: Readonly<
    Record<
      string,
      ReadonlyArray<{
        readonly text: string;
        readonly disabled?: boolean;
        readonly onPress: () => void;
      }>
    >
  >;
  // `renderers.code` brings the buttons for copying and wrapping.
  readonly enableCodeBlockWrapToggle?: boolean;
  readonly onCopyPress?: () => void;
  readonly accessibilityLabels?: AccessibilityLabels;
  // There are no spoilers, and GitHub's flavour is the only one.
  readonly spoilerOverlay?: "solid" | "particles";
  readonly flavor?: "github" | "commonmark";
}

export interface EnrichedMarkdownTextProps extends MissingProps {
  readonly markdown: string;
  readonly markdownStyle?: MarkdownStyle;
  /** Only these two, by name: the build has to read the properties of a native style. */
  readonly containerStyle?: Pick<ViewStyle, "flexShrink" | "minWidth">;
  /** Without it each block reads in the direction of its first letter. */
  readonly writingDirection?: "ltr" | "rtl" | "auto";
  /**
   * `latexMath` is not read: a formula shows its source. Alerts and the backslashes of Windows
   * paths are always kept.
   */
  readonly md4cFlags?: {
    readonly hardSoftBreaks?: boolean;
    readonly latexMath?: boolean;
    readonly admonitions?: boolean;
    readonly preserveWindowsPaths?: boolean;
  };
  /** Keep the identity of a renderer: a new one draws its blocks again. */
  readonly renderers?: MarkdownRenderers;
  readonly linkRecognition?: { readonly text?: RegExp };
  readonly linkPillContent?: Readonly<Record<string, LinkPillContent>>;
  /** The links written in the text, when they change. Recognized text is not among them. */
  readonly onLinksChange?: (links: MarkdownLinkOccurrence[]) => void;
  readonly onLinkPress?: (event: { url: string }) => void;
  readonly onLinkLongPress?: (event: { url: string }) => void;
  readonly onImagePress?: (event: { url: string }) => void;
  readonly resolveImageSource?: (
    image: MarkdownImageOccurrence,
  ) => Promise<MarkdownImageSource | undefined> | MarkdownImageSource | undefined;
  readonly enableTaskListItemToggle?: boolean;
  readonly onTaskListItemPress?: (event: TaskListItemPressEvent) => void;
}

const NO_STYLE: MarkdownStyle = {};
const NO_RENDERERS: MarkdownRenderers = {};

/** Keeps the object of an earlier render while a new one says the same. */
export function useSameData<T>(value: T): T {
  const [kept, setKept] = useState(value);
  if (sameData(kept, value)) return kept;
  setKept(value);
  return value;
}

export function EnrichedMarkdownText(props: EnrichedMarkdownTextProps) {
  const { markdown, containerStyle, linkPillContent, renderers = NO_RENDERERS } = props;
  const { linkVariants, ...ownStyle } = props.markdownStyle ?? NO_STYLE;
  const style = useSameData<MarkdownStyle>(ownStyle);

  const latest = useRef(props);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed handlers, so that a block's presses need no new render
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [actions] = useState<MarkdownActions>(() => ({
    pressLink: (url) => latest.current.onLinkPress?.({ url }),
    longPressLink: (url) => {
      const { onLinkLongPress } = latest.current;
      onLinkLongPress?.({ url });
      return onLinkLongPress !== undefined;
    },
    pressImage: (url) => latest.current.onImagePress?.({ url }),
    pressTask: (event) => latest.current.onTaskListItemPress?.(event),
    resolveImage: (image) =>
      latest.current.resolveImageSource?.({
        url: image.url,
        altText: image.altText,
        title: image.title,
      }),
  }));

  const [parse] = useState(createMarkdownParser);
  const hardSoftBreaks = props.md4cFlags?.hardSoftBreaks ?? false;
  const textLink = props.linkRecognition?.text;
  const blocks = useMemo(
    () => parse(markdown, { hardSoftBreaks, textLink }),
    [parse, markdown, hardSoftBreaks, textLink],
  );

  const links = useSameData(
    blocks.flatMap((block) =>
      block.links.filter((link) => !link.recognized).map((link) => link.url),
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the app styles links by the addresses the parser found
  useLayoutEffect(() => {
    latest.current.onLinksChange?.(links.map((url) => ({ url })));
  }, [links]);

  const lookOf = useMemo(
    () => createLinkLooks({ link: style.link, linkVariants }, linkPillContent),
    [style, linkVariants, linkPillContent],
  );

  let firstTask = 0;
  let above = 0;
  return (
    <View style={{ flexShrink: containerStyle?.flexShrink, minWidth: containerStyle?.minWidth }}>
      {blocks.map((block, index) => {
        const margins = blockMargins(block.node, style);
        const view = (
          <MarkdownBlockView
            key={index}
            block={block}
            style={style}
            looks={block.links.map((link) => lookOf(link.url))}
            marginTop={above + margins.top}
            firstTask={firstTask}
            direction={
              props.writingDirection === undefined || props.writingDirection === "auto"
                ? block.direction
                : props.writingDirection
            }
            canToggleTasks={props.enableTaskListItemToggle === true}
            resolvesImages={props.resolveImageSource !== undefined}
            renderers={renderers}
            actions={actions}
          />
        );
        above = margins.bottom;
        firstTask += block.tasks;
        return view;
      })}
    </View>
  );
}
