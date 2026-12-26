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
    highlighter ??= createHighlighter() as unknown as LineRecordHighlighter;
    // The records lie in memory that the next call reuses.
    return Array.from(highlighter.tokenizeLineRecords(language, highlighter.writeInput(code)));
  },
};

registerWebModule("Highlights", highlights);
