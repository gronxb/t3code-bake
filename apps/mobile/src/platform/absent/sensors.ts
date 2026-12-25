import { NO_SUBSCRIPTION } from "./errors";

export const Accelerometer = {
  setUpdateInterval(_milliseconds: number): void {},
  addListener: (
    _listener: (sample: { x: number; y: number; z: number; timestamp: number }) => void,
  ) => NO_SUBSCRIPTION,
};
