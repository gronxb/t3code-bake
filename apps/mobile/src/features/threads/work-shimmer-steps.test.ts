import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { SHIMMER_PAUSE_MS, SHIMMER_SWEEP_MS, startShimmerSteps } from "./work-shimmer-steps";

it("pulses a readable label, rests at full opacity and stops on cleanup", () => {
  vi.useFakeTimers();
  try {
    const values: number[] = [];
    const stop = startShimmerSteps({ setValue: (value) => values.push(value) });
    vi.advanceTimersByTime(SHIMMER_SWEEP_MS);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0.8);
    expect(Math.min(...values)).toBeLessThan(1);
    expect(Math.max(...values)).toBe(1);
    expect(values.at(-1)).toBe(1);
    const count = values.length;
    vi.advanceTimersByTime(SHIMMER_PAUSE_MS);
    expect(values).toHaveLength(count);
    vi.advanceTimersByTime(SHIMMER_SWEEP_MS / 2);
    expect(values.at(-1)).toBeLessThan(1);
    stop();
    expect(values.at(-1)).toBe(1);
    const stopped = values.length;
    vi.advanceTimersByTime(SHIMMER_SWEEP_MS * 3);
    expect(values).toHaveLength(stopped);
  } finally {
    vi.useRealTimers();
  }
});
