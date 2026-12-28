import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vite-plus/test";
import { buildAppleHighlights } from "./build-highlights.mts";

it.each(["ios", "apple"] as const)("builds the requested HighlightsC slices for %s", (target) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "highlight test "));
  const calls: string[][] = [];
  try {
    const framework = buildAppleHighlights(target, work, (tool, args) => {
      calls.push([tool, ...args]);
      return "/the SDK";
    });
    const expected: [string, string, ...string[]][] = [
      ["iphoneos", "-miphoneos-version-min=15.0", "arm64"],
      ["iphonesimulator", "-mios-simulator-version-min=15.0", "arm64", "x86_64"],
    ];
    if (target === "apple")
      expected.push(["macosx", "-mmacosx-version-min=14.0", "arm64", "x86_64"]);
    const compiles = calls.filter((call) => call.includes("clang"));
    expect(compiles).toHaveLength(expected.length * 4);
    const pack = calls.at(-1)!;
    expect(pack.slice(0, 2)).toEqual(["xcodebuild", "-create-xcframework"]);
    expect(pack.slice(-2)).toEqual(["-output", path.join(work, "HighlightsC.xcframework")]);
    expect(framework).toBe(pack.at(-1));
    expect(pack.filter((arg) => arg === "-library")).toHaveLength(expected.length);
    for (const [sdk, version, ...architectures] of expected) {
      const slice = compiles.filter((call) => call[2] === sdk);
      expect(slice.map((call) => path.basename(call[call.indexOf("-c") + 1]!)).sort()).toEqual([
        "highlights.c",
        "t3_highlights.c",
        "wasm-rt-impl.c",
        "wasm-rt-mem-impl.c",
      ]);
      for (const call of slice) {
        expect(call.filter((_, i) => call[i - 1] === "-arch")).toEqual(architectures);
        expect(call).toContain(version);
        expect(call[call.indexOf("-isysroot") + 1]).toBe("/the SDK");
      }
      const library = path.join(work, sdk, "libHighlightsC.a");
      expect(pack).toContain(library);
      expect(calls).toContainEqual([
        "xcrun",
        "libtool",
        "-static",
        "-o",
        library,
        ...slice.map((call) => call.at(-1)),
      ]);
      const headers = pack[pack.indexOf(library) + 2]!;
      for (const file of ["module.modulemap", "t3_highlights.h"]) {
        expect(fs.statSync(path.join(headers, "HighlightsC", file)).size).toBeGreaterThan(0);
      }
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
