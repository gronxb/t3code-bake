import type { NativeModule } from "@bake-native/core";

/** Export a local attachment to the user's media library or a desktop save panel. */
export interface MediaLibrary extends NativeModule {
  /** Resolves after the copy completes. A dismissed save panel returns false. */
  save(uri: string, mimeType: string, name: string): Promise<boolean>;
}

declare module "@bake-native/core" {
  interface NativeModules {
    MediaLibrary: MediaLibrary;
  }
}
