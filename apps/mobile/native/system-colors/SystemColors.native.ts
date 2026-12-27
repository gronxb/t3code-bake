// SystemColors: the colours that Android 12 and later make from the wallpaper.
//
// The spec for SystemColors.kt. Only Android has such colours, so there is no file for another
// target: ask with `NativeModuleRegistry.get`, which gives null there.
import type { Int, NativeModule } from "@bake-native/core";

export interface SystemColors extends NativeModule {
  /**
   * The colours `android.R.color.system_<name>` as 0xRRGGBB, in the order of `names`. Null when
   * this Android version lacks one of them.
   */
  read(names: string[]): Int[] | null;
}

declare module "@bake-native/core" {
  interface NativeModules {
    SystemColors: SystemColors;
  }
}
