import type { NativeModule, Unsubscribe } from "@bake-native/core";

/** The oldest unacknowledged share stays available until its draft is saved. */
export interface IncomingShare extends NativeModule {
  peek(): Promise<string>;
  acknowledge(id: string): Promise<boolean>;
  onPending(listener: (value: string) => void): Unsubscribe;
}

declare module "@bake-native/core" {
  interface NativeModules {
    IncomingShare: IncomingShare;
  }
}
