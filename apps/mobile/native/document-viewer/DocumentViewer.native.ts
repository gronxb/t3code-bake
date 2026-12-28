import type { NativeModule } from "@bake-native/core";

/** Android opens a staged attachment and resolves when the external viewer returns. */
export interface DocumentViewer extends NativeModule {
  shareFile(uri: string, mimeType: string, title: string): Promise<void>;
  openFile(uri: string, mimeType: string): Promise<void>;
}

declare module "@bake-native/core" {
  interface NativeModules {
    DocumentViewer: DocumentViewer;
  }
}
