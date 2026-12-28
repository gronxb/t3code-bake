import { expect, it } from "vite-plus/test";
import type { ThreadFeedActivity } from "@t3tools/client-runtime/work-log/thread-feed";
import { linkedHistoryRows, LinkedHistoryPosition } from "./linkedHistoryPosition";

it("keeps movement between a prepend and the layout callback when the app owns anchoring", () => {
  const first = new LinkedHistoryPosition("thread", "A");
  first.measured("A", 42);
  first.scrolled(114);
  const second = first.next("thread", "B");
  second.scrolled(94);
  expect(second.measured("A", 228, 94)).toBe(280);
});

it("keeps native movement before layout and reads the host only for the pending anchor", () => {
  let reads = 0;
  const node = {
    get scrollTop() {
      reads++;
      return 94;
    },
  };
  const first = new LinkedHistoryPosition("thread", "A");
  first.measuredAt("A", 42, node);
  first.scrolled(114);
  const second = first.next("thread", "B");
  second.measuredAt("B", 42, node);
  expect(reads).toBe(0);
  expect(second.measuredAt("A", 228, node)).toBe(280);
  expect(second.measuredAt("A", 228, node)).toBeUndefined();
  expect(reads).toBe(1);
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

it("follows the original activity when older activities join its group", () => {
  const initial = new LinkedHistoryPosition("thread", "activity-10");
  initial.measured("activity-10", 42);
  const merged = initial.next("thread", "activity-7");
  merged.measured("activity-7", 42);
  expect(merged.measured("activity-10", 162)).toBe(120);
  const older = merged.next("thread", "message");
  older.measured("message", 0);
  expect(older.measured("activity-7", 200)).toBe(278);
  expect(initial.next("thread", "other").measured("other", 42)).toBeUndefined();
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

it("keeps the last measured row through two page commits before layout", () => {
  const initial = new LinkedHistoryPosition("thread", "cmd-10");
  initial.measured("cmd-10", 66);
  initial.scrolled(100);
  const second = initial.next("thread", "p1").next("thread", "p2");
  expect(second.measured("cmd-10", 354)).toBe(388);
});

it("uses the next measured row when an answer folds into its request", () => {
  const initial = new LinkedHistoryPosition("thread", "answer", undefined, "message");
  initial.measured("answer", 66);
  initial.measured("message", 138);
  initial.scrolled(100);
  const older = initial.next("thread", "old", "question", (id) => id !== "answer");
  expect(older.measured("message", 256)).toBe(218);
});

it("keeps individual activity keys and spacing when both ends of a group change", () => {
  const group = (first: string, ...rest: string[]) =>
    linkedHistoryRows([
      {
        type: "activity-group",
        id: first,
        createdAt: "2026-08-29T00:00:00Z",
        runId: null,
        activities: [first, ...rest].map((id) => ({ id }) as ThreadFeedActivity),
      },
    ]);
  const before = group("cmd-10", "cmd-11");
  const after = group("cmd-9", "cmd-10", "cmd-11", "cmd-12");
  expect(after.slice(1, 3).map((row) => row.id)).toEqual(before.map((row) => row.id));
  expect(after.map((row) => "activity" in row && row.continued)).toEqual([false, true, true, true]);
});

it("retains an unchanged first measurement when a live second row arrives", () => {
  const first = new LinkedHistoryPosition("thread", "A");
  first.measured("A", 42);
  const live = first.next("thread", "A", "B");
  expect(live.next("thread", "older", "A").measured("A", 114)).toBe(72);
});
