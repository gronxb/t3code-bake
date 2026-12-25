import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { withinTime } from "./withinTime";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("gives the result of work that ends in time, and leaves no timer behind", async () => {
  await expect(withinTime(Promise.resolve(7), 100, "It")).resolves.toBe(7);
  await expect(withinTime(Promise.reject(new Error("no")), 100, "It")).rejects.toThrow("no");
  expect(vi.getTimerCount()).toBe(0);
});

it("fails when the work never answers", async () => {
  const waiting = expect(withinTime(new Promise(() => {}), 100, "The database")).rejects.toThrow(
    "The database did not answer within 100 ms.",
  );
  await vi.advanceTimersByTimeAsync(100);
  await waiting;
});
