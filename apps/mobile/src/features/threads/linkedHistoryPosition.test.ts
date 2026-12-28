import { expect, it } from "vite-plus/test";
import { LinkedHistoryPosition } from "./linkedHistoryPosition";

it("keeps the same message at the top across two prepends and removal of the load button", () => {
  const first = new LinkedHistoryPosition("thread", "A");
  first.measured("A", 42);
  const second = first.next("thread", "B");
  second.measured("B", 42);
  expect(second.measured("A", 228)).toBe(186);
  expect(second.measured("A", 232)).toBeUndefined();
  const third = second.next("thread", "C");
  expect(third.measured("B", 186)).toBe(330);
  third.measured("C", 0);
  expect(third.next("thread", "C")).toBe(third);
});

it("uses the last scroll before loading and lets browser anchoring stand", () => {
  const first = new LinkedHistoryPosition("thread", "A");
  first.measured("A", 42);
  first.scrolled(114);
  const second = first.next("thread", "B");
  second.scrolled(300);
  expect(second.measured("A", 228)).toBeUndefined();
  expect(first.next("thread", "B").measured("A", 228)).toBe(300);
});

it("leaves a replacement thread or an unmeasured row alone", () => {
  const first = new LinkedHistoryPosition("thread", "A");
  expect(first.next("thread", "B").measured("A", 228)).toBeUndefined();
  first.measured("A", 42);
  first.scrolled(114);
  const replacement = first.next("other", "B");
  expect(replacement.measured("A", 228)).toBeUndefined();
  expect(replacement.measured("B", 0)).toBeUndefined();
  expect(replacement.next("other", "C").measured("B", 50)).toBe(50);
});
