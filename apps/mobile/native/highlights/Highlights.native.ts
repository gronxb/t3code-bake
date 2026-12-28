// Highlights: upstream's code highlighter, @pierre/highlights compiled to C (modules/t3-highlights).
//
//   import { Highlights } from '../native/highlights/Highlights.native';
//   const records = Highlights.tokenize('const a = 1;', languageId);
//
// The spec for Highlights.swift, Highlights.kt with android/jni.c, highlights.rs with
// the crate in windows/, and Highlights.web.ts, which runs the package's own WebAssembly.
//
// Engine gap (#1170): an app module takes no C sources. `scripts/build-highlights.mts` compiles them
// before packaging. Use `node scripts/build-highlights.mts apple` for the combined iOS and macOS
// framework, or `android` for JNI. Windows builds the C sources with the crate.
import { NativeModuleRegistry, type Int, type NativeModule } from "@bake-native/core";

/** Splits code into tokens. It knows no colors: a token id is an index into a theme. */
export interface Highlights extends NativeModule {
  /**
   * Pairs of (end of the token in UTF-16 units, token id). The id 4294967295 ends a line, and its
   * end is where the next line starts. Null when the lexer could not run.
   */
  tokenize(code: string, language: Int): Int[] | null;
}

export const Highlights =
  /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Highlights>("Highlights");

declare module "@bake-native/core" {
  interface NativeModules {
    Highlights: Highlights;
  }
}
