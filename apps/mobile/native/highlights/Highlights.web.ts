// Highlights on the web: the WebAssembly build the C of the other targets is made from.
// Spec: Highlights.native.ts.
import { registerWebModule } from "@bake-native/core";
import { createHighlighter } from "@pierre/highlights";

import type { Highlights } from "./Highlights.native";

// The highlighter's line-record API, which `Highlighter` does not declare.
interface LineRecordHighlighter {
  writeInput(input: string): number;
  tokenizeLineRecords(language: number, byteLength: number): Uint32Array;
}

let highlighter: LineRecordHighlighter | undefined;

export const highlights: Pick<Highlights, "tokenize"> = {
  tokenize(code, language) {
    // The lexer writes its language ID to one byte and would silently wrap.
    if (!Number.isInteger(language) || language < 0 || language > 255) return null;
    highlighter ??= createHighlighter() as unknown as LineRecordHighlighter;
    try {
      // The records lie in memory that the next call reuses.
      return Array.from(highlighter.tokenizeLineRecords(language, highlighter.writeInput(code)));
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
      // As in the native lexer, discard the trapped instance before the next call.
      highlighter = undefined;
      return null;
    }
  },
};

registerWebModule("Highlights", highlights);
