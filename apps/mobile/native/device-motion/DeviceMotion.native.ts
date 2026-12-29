import type { NativeModule, Unsubscribe } from "@bake-native/core";

/** Acceleration including gravity in g, with monotonic time in milliseconds. */
export interface MotionSample {
  x: number;
  y: number;
  z: number;
  timestamp: number;
}

export interface DeviceMotion extends NativeModule {
  /** Observe the accelerometer at 50 ms intervals while the preview is active. */
  onSample(listener: (sample: MotionSample) => void): Unsubscribe;
}

declare module "@bake-native/core" {
  interface NativeModules {
    DeviceMotion: DeviceMotion;
  }
}
