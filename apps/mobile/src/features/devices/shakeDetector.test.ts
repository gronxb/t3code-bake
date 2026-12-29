import { expect, it } from "vite-plus/test";
import { Accelerometer } from "../../platform/absent/sensors";
import { createShakeDetector, type AccelerationSample } from "./shakeDetector";

it("toggles once per shake and ignores queued samples after leaving the preview", () => {
  let sample: (value: AccelerationSample) => void = () => {};
  let stops = 0;
  const toggles: number[] = [];
  const shaken = createShakeDetector();
  const subscription = Accelerometer.addListener(
    (value) => {
      if (shaken(value)) toggles.push(value.timestamp);
    },
    {
      onSample(listener) {
        sample = listener;
        return () => {
          stops++;
        };
      },
    },
  );
  const jolt = (timestamp: number, z = 2) => sample({ x: 0, y: 0, z, timestamp });
  jolt(0, 1);
  jolt(50);
  jolt(700);
  jolt(750);
  jolt(800);
  jolt(850);
  jolt(1750);
  jolt(2350);
  expect(toggles).toEqual([750, 2350]);
  subscription.remove();
  subscription.remove();
  jolt(3400);
  jolt(3450);
  expect(stops).toBe(1);
  expect(toggles).toEqual([750, 2350]);
});

it("allows preview controls without a motion sensor", () => {
  Accelerometer.addListener(() => {
    throw new Error("unexpected sample");
  }, null).remove();
});
