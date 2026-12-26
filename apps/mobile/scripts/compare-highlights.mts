// Runs the C of modules/t3-highlights and the WebAssembly it was made from over the source files of
// this repository (without the copies in .repos), and stops at the first file whose tokens differ. Needs Rust and a C compiler.
//
//   node scripts/compare-highlights.mts
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { createHighlighter } from "@pierre/highlights";

import { HIGHLIGHTS_LANGUAGE_IDS } from "../src/lib/highlights.generated.ts";

const root = NodePath.resolve(import.meta.dirname, "../../..");
const crate = NodePath.join(import.meta.dirname, "../native/highlights/windows/Cargo.toml");

const files = NodeChildProcess.execFileSync("git", ["ls-files", ":!.repos"], {
  cwd: root,
  maxBuffer: 1 << 28,
})
  .toString()
  .split("\n")
  .flatMap((file) => {
    const id = HIGHLIGHTS_LANGUAGE_IDS[NodePath.extname(file).slice(1).toLowerCase()] ?? 0;
    const path = NodePath.join(root, file);
    if (id === 0 || !NodeFS.statSync(path, { throwIfNoEntry: false })?.isFile()) return [];
    // Rust reads UTF-8 only, and the generated C is one file of 5 MB.
    const bytes = NodeFS.readFileSync(path);
    const text = bytes.toString();
    return bytes.length < 1_000_000 && Buffer.from(text).equals(bytes)
      ? [{ id, file, path, text }]
      : [];
  });

const native = NodeChildProcess.execFileSync(
  "cargo",
  ["run", "--release", "--quiet", "--manifest-path", crate, "--example", "records"],
  {
    input: files.map(({ id, path }) => `${id} ${path}\n`).join(""),
    maxBuffer: 1 << 30,
    stdio: ["pipe", "pipe", "inherit"],
  },
)
  .toString()
  .trimEnd()
  .split(/\r?\n/u);

const highlighter = createHighlighter() as unknown as {
  writeInput(input: string): number;
  tokenizeLineRecords(language: number, byteLength: number): Uint32Array;
};
let tokens = 0;
for (const [index, { id, file, text }] of files.entries()) {
  const records = highlighter.tokenizeLineRecords(id, highlighter.writeInput(text));
  const hash =
    records.reduce((sum, record) => Math.imul(sum ^ record, 0x01000193), 0x811c9dc5) >>> 0;
  if (`${records.length} ${hash}` !== native[index]) throw new Error(`${file}: the tokens differ`);
  tokens += records.length / 2;
}
if (files.length === 0 || native.length !== files.length)
  throw new Error("Not every file was read.");
console.log(`${files.length} files, ${tokens} records, no difference`);
