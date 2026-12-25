// Types of the text component upstream draws answers with. The component itself is ./markdown.tsx.
import type { NativeSyntheticEvent } from "./react-native-gaps";

export type MarkdownStyle = Readonly<Record<string, any>>;
export type AccessibilityLabels = Readonly<Record<string, any>>;
export type MarkdownCodeBlock = Readonly<Record<string, any>>;
export type MarkdownImageBlock = Readonly<Record<string, any>>;
export type MarkdownImageOccurrence = Readonly<Record<string, any>>;
export type MarkdownImageSource = Readonly<Record<string, any>>;
export type MarkdownLinkOccurrence = Readonly<Record<string, any>>;
export type LinkPillContent = Readonly<Record<string, any>>;
export type TextSelectionMenuConfig = Readonly<Record<string, any>>;
export type TextHighlight = Readonly<Record<string, any>>;
export type SelectionCopyEvent = Readonly<Record<string, any>>;
export type TextPressEvent = NativeSyntheticEvent<any>;
export type HighlightLayoutEvent = NativeSyntheticEvent<any>;
export type RenderedTextChangeEvent = NativeSyntheticEvent<any>;
export { EnrichedMarkdownText } from "./markdown";
