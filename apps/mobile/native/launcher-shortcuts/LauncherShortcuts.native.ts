import type { NativeModule, Unsubscribe } from "@bake-native/core";

export interface LauncherItem {
  id: string;
  title: string;
  href: string;
}

export interface LauncherShortcuts extends NativeModule {
  publish(items: LauncherItem[]): Promise<void>;
  onAction(listener: (href: string) => void): Unsubscribe;
}

declare module "@bake-native/core" {
  interface NativeModules {
    LauncherShortcuts: LauncherShortcuts;
  }
}
