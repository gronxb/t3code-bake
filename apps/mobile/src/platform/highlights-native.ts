/** Upstream's compiled code highlighter. Without it the app shows code as plain text. */
export interface T3Highlights {
  tokenize(code: string, language: number): ArrayBuffer;
}
