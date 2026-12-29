import { NativeModuleRegistry } from "@bake-native/core";
import type { DeviceMotion, MotionSample } from "../../../native/device-motion/DeviceMotion.native";
import { NO_SUBSCRIPTION } from "./errors";

export const Accelerometer = {
  addListener(
    listener: (sample: MotionSample) => void,
    source:
      | Pick<DeviceMotion, "onSample">
      | null
      | undefined = NativeModuleRegistry.get<DeviceMotion>("DeviceMotion"),
  ) {
    if (!source) return NO_SUBSCRIPTION;
    let active = true;
    const unsubscribe = source.onSample((sample) => {
      if (active) listener(sample);
    });
    return {
      remove() {
        if (!active) return;
        active = false;
        unsubscribe();
      },
    };
  },
};
