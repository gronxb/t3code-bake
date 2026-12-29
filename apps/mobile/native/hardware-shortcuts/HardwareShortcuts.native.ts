import type { NativeModule, Unsubscribe } from "@bake-native/core";

export interface HardwareShortcuts extends NativeModule {
  setCommands(commands: string[]): void;
  onCommand(listener: (command: string) => void): Unsubscribe;
}

declare module "@bake-native/core" {
  interface NativeModules {
    HardwareShortcuts: HardwareShortcuts;
  }
}
