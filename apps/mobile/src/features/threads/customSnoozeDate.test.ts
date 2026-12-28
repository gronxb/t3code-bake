import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  applySnoozePickerDate,
  applySnoozePickerTime,
  snoozeDayChoices,
  snoozeDayOf,
  withSnoozeDay,
  withSnoozeTime,
} from "./customSnoozeDate";

describe("custom snooze calendar conversion", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("does not label a skipped date with the following day's name", () => {
    vi.stubEnv("TZ", "Pacific/Apia");
    const choices = snoozeDayChoices(new Date(2011, 11, 29), "en");
    expect(choices.slice(0, 3).map(({ value }) => value)).toEqual([0, 2, 3]);
  });

  it("keeps the selected occurrence of a repeated hour on the calendar and wheels", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const second = new Date("2026-11-01T01:30:12.345-08:00");
    const edited = new Date("2026-11-01T01:31:00-08:00");
    expect(applySnoozePickerTime(second, edited)).toEqual(edited);
    expect(withSnoozeTime(second, { minutes: 31 })).toEqual(edited);
    expect(applySnoozePickerDate(second, new Date("2026-11-01T00:00Z"))).toEqual(second);
    expect(withSnoozeDay(second, new Date(2026, 9, 31), 1)).toEqual(second);
  });

  it("stays on the selected snooze date even when there is no 23:30", () => {
    vi.stubEnv("TZ", "America/Scoresbysund");
    const previous = new Date("2026-03-27T23:30:00-02:00");
    const expected = new Date("2026-03-28T22:30:00-02:00");
    expect(applySnoozePickerDate(previous, new Date("2026-03-28T00:00Z"))).toEqual(expected);
    expect(withSnoozeDay(previous, previous, 1)).toEqual(expected);
    expect(withSnoozeTime(expected, { hours: 23 })).toEqual(expected);
  });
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
