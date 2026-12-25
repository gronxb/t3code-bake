import { describe, expect, it } from "vite-plus/test";
import {
  applySnoozePickerDate,
  snoozeDayChoices,
  snoozeDayOf,
  withSnoozeDay,
  withSnoozeTime,
} from "./customSnoozeDate";

describe("custom snooze calendar conversion", () => {
  it("applies Compose's UTC calendar day while retaining the local time", () => {
    const date = new Date(2026, 8, 16, 23, 45);
    const next = applySnoozePickerDate(date, new Date("2026-09-20T00:00:00Z"));
    expect([
      next.getFullYear(),
      next.getMonth(),
      next.getDate(),
      next.getHours(),
      next.getMinutes(),
    ]).toEqual([2026, 8, 20, 23, 45]);
    expect(date.getDate()).toBe(16);
  });
});

describe("custom snooze wheels", () => {
  const today = new Date(2026, 11, 30, 23, 10);

  it("reads back every day it offers, across the end of a year and clock changes", () => {
    const date = new Date(2026, 11, 31, 0, 10);
    expect(snoozeDayOf(date, today)).toBe(1);
    for (const { value } of snoozeDayChoices(today, "en")) {
      const next = withSnoozeDay(date, today, value);
      expect(snoozeDayOf(next, today)).toBe(value);
    }
    expect(withSnoozeDay(date, today, 3).toDateString()).toBe(new Date(2027, 0, 2).toDateString());
  });

  it("changes the hour or the minute and leaves the rest", () => {
    const date = new Date(2026, 8, 16, 23, 45, 30);
    expect(withSnoozeTime(date, { hours: 7 })).toEqual(new Date(2026, 8, 16, 7, 45));
    expect(withSnoozeTime(date, { minutes: 5 })).toEqual(new Date(2026, 8, 16, 23, 5));
  });
});
