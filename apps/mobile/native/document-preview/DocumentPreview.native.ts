import type { NativeModule } from "@bake-native/core";

export interface PreviewDocument {
  uri: string;
  title: string;
  identifier: string;
  webLink: boolean;
}

/** iOS Quick Look. The opening promise settles when the viewer closes. */
export interface DocumentPreview extends NativeModule {
  presentFile(document: PreviewDocument): Promise<void>;
  dismissFile(identifier: string): Promise<void>;
  isFilePreviewFinished(identifier: string): boolean;
}

declare module "@bake-native/core" {
  interface NativeModules {
    DocumentPreview: DocumentPreview;
  }
}
