// A denied clipboard request reports E_PERMISSION. Other failures report E_FAILED.
import { NativeModuleRegistry, type NativeModule } from "@bake-native/core";

/** The system clipboard as plain text. */
export interface Clipboard extends NativeModule {
  /** Replaces the clipboard's contents with `text`. */
  writeText(text: string): Promise<void>;
  /**
   * The clipboard's text, or null when it holds none.
   * @throws E_PERMISSION the user did not allow pasting from other apps
   */
  readText(): Promise<string | null>;
}

export const Clipboard = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Clipboard>("Clipboard");

declare module "@bake-native/core" {
  interface NativeModules {
    Clipboard: Clipboard;
  }
}
