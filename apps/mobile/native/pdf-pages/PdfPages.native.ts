import type { Int, NativeModule } from "@bake-native/core";

export interface PdfOpenResult {
  documentId: Int;
  pages: Int;
  passwordRequired: boolean;
}

export interface PdfPageResult {
  uri: string;
  width: Int;
  height: Int;
}

/** Desktop PDF rasterization for a prepared local copy. Pages are zero-based. */
export interface PdfPages extends NativeModule {
  open(uri: string, password: string): Promise<PdfOpenResult>;
  render(documentId: Int, page: Int, maxEdge: Int): Promise<PdfPageResult>;
  close(documentId: Int): void;
}

declare module "@bake-native/core" {
  interface NativeModules {
    PdfPages: PdfPages;
  }
}
