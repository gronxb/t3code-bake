import { useMemo } from "react";

import { resolveHighlightLanguage } from "../../lib/highlightLanguage";
import {
  highlightCode,
  type HighlightedLines,
  type HighlightScheme,
  type SyntaxColors,
} from "../../lib/highlights";

export function useMarkdownCodeHighlight(input: {
  readonly code: string;
  readonly enabled: boolean;
  readonly language: string | null | undefined;
  readonly theme: HighlightScheme;
  /** Colours by kind of token, in place of the theme's. */
  readonly colors?: SyntaxColors;
}): HighlightedLines | null {
  const { code, enabled, theme, colors } = input;
  const language = input.language?.trim();
  return useMemo(
    () =>
      enabled && language
        ? highlightCode(code, resolveHighlightLanguage({ language }), theme, colors)
        : null,
    [code, enabled, language, theme, colors],
  );
}
