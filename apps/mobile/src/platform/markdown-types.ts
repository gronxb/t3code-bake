// Adapted from BakeNative's registry module enriched-markdown 1.0.8 (types.ts), Apache-2.0.
// The names and shapes are those upstream's Markdown library gives this app.
import type { ReactElement } from "react";

export interface MarkdownTextStyle {
  readonly color?: string;
  readonly fontFamily?: string;
  readonly fontSize?: number;
  readonly fontWeight?: string;
  readonly lineHeight?: number;
  readonly marginTop?: number;
  readonly marginBottom?: number;
  readonly textAlign?: "auto" | "left" | "right" | "center" | "justify";
}

interface MarkdownFrameStyle extends MarkdownTextStyle {
  readonly backgroundColor?: string;
  readonly borderColor?: string;
  readonly borderRadius?: number;
  readonly borderWidth?: number;
}

export interface MarkdownCodeBlockStyle extends MarkdownFrameStyle {
  readonly padding?: number;
  /** Not drawn: this component has no highlighter. `renderers.code` draws coloured code. */
  readonly syntaxColors?: Readonly<Record<string, string>>;
}

export interface MarkdownLinkStyle {
  readonly fontFamily?: string;
  readonly color?: string;
  readonly underline?: boolean;
  readonly backgroundColor?: string;
}

export interface MarkdownLinkVariantStyle extends MarkdownLinkStyle {
  readonly pill?:
    | boolean
    | {
        readonly borderRadius?: number;
        readonly paddingHorizontal?: number;
        readonly paddingVertical?: number;
        readonly borderWidth?: number;
        readonly borderColor?: string;
      };
  /** Not drawn yet, see the note on icons in markdown-text.tsx. */
  readonly inlineIcon?: { readonly iconUri: string; readonly iconTintColor?: string };
}

export interface MarkdownStyle {
  readonly paragraph?: MarkdownTextStyle;
  readonly h1?: MarkdownTextStyle;
  readonly h2?: MarkdownTextStyle;
  readonly h3?: MarkdownTextStyle;
  readonly h4?: MarkdownTextStyle;
  readonly h5?: MarkdownTextStyle;
  readonly h6?: MarkdownTextStyle;
  readonly strong?: Pick<MarkdownTextStyle, "color" | "fontFamily" | "fontWeight">;
  readonly link?: MarkdownLinkStyle;
  /** Keyed by a regular expression over the link's URL; the longest pattern wins. */
  readonly linkVariants?: Readonly<Record<string, MarkdownLinkVariantStyle>>;
  readonly code?: MarkdownFrameStyle;
  readonly codeBlock?: MarkdownCodeBlockStyle;
  readonly blockquote?: MarkdownFrameStyle & { readonly gapWidth?: number };
  readonly list?: MarkdownTextStyle & {
    readonly bulletColor?: string;
    readonly markerColor?: string;
    readonly gapWidth?: number;
  };
  readonly thematicBreak?: {
    readonly color?: string;
    readonly height?: number;
    readonly marginTop?: number;
    readonly marginBottom?: number;
  };
  readonly table?: MarkdownFrameStyle & {
    readonly headerFontFamily?: string;
    readonly headerTextColor?: string;
    readonly headerBackgroundColor?: string;
    readonly rowEvenBackgroundColor?: string;
    readonly rowOddBackgroundColor?: string;
    readonly cellPaddingHorizontal?: number;
    readonly cellPaddingVertical?: number;
  };
  readonly taskList?: {
    readonly checkedColor?: string;
    readonly checkedTextColor?: string;
    readonly borderColor?: string;
    readonly checkedStrikethrough?: boolean;
  };
  /** Not drawn: formulas are left out. */
  readonly math?: MarkdownFrameStyle & { readonly padding?: number };
  readonly inlineMath?: { readonly color?: string };
}

export interface LinkPillContent {
  readonly label?: string;
  readonly iconUri?: string;
  readonly iconTintColor?: string;
}

export interface MarkdownImageBlock {
  readonly url: string;
  readonly altText: string;
  readonly title: string;
}
export type MarkdownImageOccurrence = MarkdownImageBlock;
export interface MarkdownImageSource {
  readonly uri: string;
  readonly headers?: Record<string, string>;
}

export interface MarkdownCodeBlock {
  readonly language: string;
  readonly code: string;
  /** Always true, as upstream's library reports it for this app. */
  readonly isComplete: boolean;
}

export interface MarkdownLinkOccurrence {
  readonly url: string;
}

/** Return an element to draw it in place of the block, or nothing to keep the block. */
export interface MarkdownRenderers {
  readonly image?: (block: MarkdownImageBlock) => ReactElement | undefined;
  readonly code?: (block: MarkdownCodeBlock) => ReactElement | undefined;
}

export interface TaskListItemPressEvent {
  /** Counts the document's checkboxes. */
  readonly index: number;
  /** The new state. */
  readonly checked: boolean;
  readonly text: string;
}

export interface AccessibilityLabels {
  readonly codeBlock?: { readonly wrap?: string; readonly unwrap?: string };
  readonly list?: Readonly<Record<string, string>>;
  readonly blockquote?: Readonly<Record<string, string>>;
  readonly table?: Readonly<Record<string, string>>;
  readonly math?: Readonly<Record<string, string>>;
  readonly rotor?: Readonly<Record<string, string>>;
}

export interface TextSelectionMenuConfig {
  readonly copy?: { readonly label?: string };
  readonly copyAsMarkdown?: { readonly label?: string };
  readonly copyImageUrl?: {
    readonly label?: string;
    readonly pluralLabels?: Readonly<Record<string, string>>;
  };
}

// The app names the types below, but this component never sends these events yet.
export interface SelectionCopyEvent {
  readonly text: string;
  readonly format: "plain" | "markdown" | "imageUrls";
  readonly selection: { readonly start: number; readonly end: number };
  readonly markdown: string;
}
export interface TextPressEvent {
  readonly index: number;
  readonly text: string;
}
export interface TextHighlight {
  readonly start: number;
  readonly end: number;
  readonly color: string;
  readonly borderRadius?: number;
  readonly padding?: number;
}
export interface RenderedTextChangeEvent {
  readonly text: string;
  readonly blocks: ReadonlyArray<{
    readonly start: number;
    readonly end: number;
    readonly kind: "text" | "code" | "table";
  }>;
}
export interface HighlightLayoutEvent {
  readonly highlights: ReadonlyArray<{
    readonly index: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>;
}
