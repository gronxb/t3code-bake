import { expect, it } from "vite-plus/test";
import { LinkedHistoryPosition } from "./linkedHistoryPosition";

it("keeps movement between a prepend and the layout callback when the app owns anchoring", () => {
  const first = new LinkedHistoryPosition("thread", "A");
  first.measured("A", 42);
  first.scrolled(114);
  const second = first.next("thread", "B");
  second.scrolled(94);
  expect(second.measured("A", 228, undefined, 0, 94)).toBe(280);
});

it("uses the actual position when a short page cannot scroll yet", () => {
  const initial = new LinkedHistoryPosition("thread", "A");
  initial.measured("A", 42);
  const short = initial.next("thread", "B");
  short.measured("B", 42);
  expect(short.measured("A", 242)).toBe(200);
  short.restoredAt({ scrollTop: 0 });
  expect(short.next("thread", "C").measured("B", 292)).toBe(250);
});

it("follows the bottom of an activity group when older activities join it", () => {
  const initial = new LinkedHistoryPosition("thread", "activity-10");
  initial.measured("activity-10", 42, "last", 80);
  const merged = initial.next("thread", "activity-7");
  expect(merged.measured("activity-7", 42, "last", 200)).toBe(120);
  const older = merged.next("thread", "message");
  older.measured("message", 0);
  expect(older.measured("activity-4", 150, "last", 250)).toBe(278);
  expect(initial.next("thread", "other").measured("other", 42, "unrelated", 200)).toBeUndefined();
});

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
