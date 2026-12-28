import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  calendarWeeks,
  clampDate,
  daysInMonth,
  from24Hour,
  isCalendarDayDisabled,
  parseComposeInitialDate,
  shiftMonth,
  shiftYearClamped,
  stepLocalHour,
  stepLocalMinute,
  to24Hour,
  toComposeSelectedDate,
  withCalendarDate,
  withDayPeriod,
  withLocalTime,
} from "./date-time-picker-logic";

describe("date-time-picker-logic", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([true, false])("skips the missing hour in both directions (24-hour mode %s)", (use24) => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const before = new Date("2026-03-08T01:35:12.456-08:00");
    const after = new Date("2026-03-08T03:35:12.456-07:00");
    expect(stepLocalHour(after, -1, use24)).toEqual(before);
    expect(stepLocalHour(before, 1, use24)).toEqual(after);
  });

  it("keeps the selected occurrence of a repeated hour when editing minutes", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    for (const offset of ["-07:00", "-08:00"]) {
      const start = new Date(`2026-11-01T01:35:12.456${offset}`);
      expect(stepLocalMinute(start, 1).getTime()).toBe(start.getTime() + 60_000);
    }
  });

  it("keeps the second occurrence when confirming the same calendar date", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const second = new Date("2026-11-01T01:30:12.345-08:00");
    expect(withCalendarDate(second, 2026, 10, 1)).toEqual(second);
  });

  it("keeps the chosen day when its final hour is skipped", () => {
    vi.stubEnv("TZ", "America/Scoresbysund");
    const previous = new Date("2026-03-27T23:30:12.345-02:00");
    const morning = new Date("2026-03-28T11:30:12.345-02:00");
    const lastHour = new Date("2026-03-28T22:30:12.345-02:00");
    expect(withCalendarDate(previous, 2026, 2, 28)).toEqual(lastHour);
    expect(withDayPeriod(morning, "pm")).toEqual(lastHour);
  });

  it("checks date limits against the real end of shortened and repeated days", () => {
    vi.stubEnv("TZ", "America/Scoresbysund");
    const midnight = new Date("2026-03-29T00:00:00-01:00");
    expect(isCalendarDayDisabled(2026, 2, 28, midnight)).toBe(true);
    const repeated = new Date("2026-10-24T23:30:00-02:00");
    expect(isCalendarDayDisabled(2026, 9, 24, repeated)).toBe(false);
  });

  it("does not offer a calendar day skipped by a date-line change", () => {
    vi.stubEnv("TZ", "Pacific/Apia");
    expect(isCalendarDayDisabled(2011, 11, 30)).toBe(true);
    expect(isCalendarDayDisabled(2011, 11, 31)).toBe(false);
  });

  it("retains the rest of a month when the last local day was skipped", () => {
    vi.stubEnv("TZ", "Pacific/Kiritimati");
    const day = new Date(1994, 11, 30, 12);
    expect(daysInMonth(1994, 11)).toBe(31);
    expect(withCalendarDate(day, 1994, 11, 30)).toEqual(day);
    expect(isCalendarDayDisabled(1994, 11, 31)).toBe(true);
  });

  it.each([
    ["Pacific/Kiritimati", "1994-12-31"],
    ["Pacific/Apia", "2011-12-30"],
  ])("keeps a skipped initial day unselected in its month in %s", (zone, date) => {
    vi.stubEnv("TZ", zone);
    const { selected, viewDate } = parseComposeInitialDate(date + "T00:00:00Z", "date");
    expect(selected).toBeNull();
    expect(viewDate.getMonth()).toBe(11);
    expect(viewDate.getFullYear()).toBe(Number(date.slice(0, 4)));
  });

  it.each([
    ["02:00", "02:44", "+12:45"],
    ["03:45", "03:59", "+13:45"],
  ] as const)("wraps minutes within the partial hour starting at %s", (first, last, offset) => {
    vi.stubEnv("TZ", "Pacific/Chatham");
    const start = new Date(`2026-09-27T${first}:12.345${offset}`);
    const end = new Date(`2026-09-27T${last}:12.345${offset}`);
    expect(stepLocalMinute(start, -1)).toEqual(end);
    expect(stepLocalMinute(end, 1)).toEqual(start);
  });

  it("wraps minutes within the available part of a half-hour clock change", () => {
    vi.stubEnv("TZ", "Australia/Lord_Howe");
    const start = new Date("2026-10-04T02:30:00+11:00");
    const end = new Date("2026-10-04T02:59:00+11:00");
    expect(stepLocalMinute(start, -1)).toEqual(end);
    expect(stepLocalMinute(end, 1)).toEqual(start);
  });

  it("clamps month-end and leap-year days while preserving local time", () => {
    expect(daysInMonth(2026, 1)).toBe(28);
    expect(daysInMonth(2028, 1)).toBe(29);
    expect(daysInMonth(2100, 1)).toBe(28);
    expect(daysInMonth(2000, 1)).toBe(29);

    const jan31 = new Date(2026, 0, 31, 14, 35, 12, 345);
    const feb2026 = withCalendarDate(jan31, 2026, 1, 31);
    expect([
      feb2026.getFullYear(),
      feb2026.getMonth(),
      feb2026.getDate(),
      feb2026.getHours(),
      feb2026.getMinutes(),
      feb2026.getSeconds(),
      feb2026.getMilliseconds(),
    ]).toEqual([2026, 1, 28, 14, 35, 12, 345]);

    const feb2028 = withCalendarDate(jan31, 2028, 1, 31);
    expect([feb2028.getFullYear(), feb2028.getMonth(), feb2028.getDate()]).toEqual([2028, 1, 29]);

    const leapDayToNonLeap = withCalendarDate(new Date(2028, 1, 29, 9, 0), 2027, 1, 29);
    expect([
      leapDayToNonLeap.getFullYear(),
      leapDayToNonLeap.getMonth(),
      leapDayToNonLeap.getDate(),
    ]).toEqual([2027, 1, 28]);

    // Base Date is not mutated.
    expect(jan31.getMonth()).toBe(0);
    expect(jan31.getDate()).toBe(31);
  });

  it("shifts months across year boundaries and clamps year jumps into min/max bounds", () => {
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });

    const min = new Date(2026, 5, 10, 0, 0);
    const max = new Date(2027, 2, 15, 23, 59);
    expect(shiftYearClamped(2027, 1, -1, min, max)).toEqual({ year: 2026, month: 5 });
    expect(shiftYearClamped(2026, 8, 1, min, max)).toEqual({ year: 2027, month: 2 });
  });

  it("round-trips 12-hour and 24-hour times and wraps without crossing calendar days", () => {
    for (let h = 0; h < 24; h += 1) {
      const { hour12, period } = from24Hour(h);
      expect(to24Hour(hour12, period)).toBe(h);
    }

    const late = new Date(2026, 4, 10, 23, 59, 30, 500);
    const wrappedHour = stepLocalHour(late, 1, true);
    expect([
      wrappedHour.getFullYear(),
      wrappedHour.getMonth(),
      wrappedHour.getDate(),
      wrappedHour.getHours(),
      wrappedHour.getMinutes(),
      wrappedHour.getSeconds(),
    ]).toEqual([2026, 4, 10, 0, 59, 30]);

    const wrappedMinute = stepLocalMinute(late, 1);
    expect([wrappedMinute.getDate(), wrappedMinute.getHours(), wrappedMinute.getMinutes()]).toEqual(
      [10, 23, 0],
    );

    const midnight = withLocalTime(late, 0, 15);
    expect(withDayPeriod(midnight, "pm").getHours()).toBe(12);
    expect(withDayPeriod(withLocalTime(late, 12, 15), "am").getHours()).toBe(0);
  });

  it("evaluates day availability and clamps timestamps against minimumDate and maximumDate", () => {
    const min = new Date(2026, 5, 10, 14, 0);
    const max = new Date(2026, 5, 20, 16, 30);

    expect(isCalendarDayDisabled(2026, 5, 9, min, max)).toBe(true);
    expect(isCalendarDayDisabled(2026, 5, 10, min, max)).toBe(false);
    expect(isCalendarDayDisabled(2026, 5, 20, min, max)).toBe(false);
    expect(isCalendarDayDisabled(2026, 5, 21, min, max)).toBe(true);

    expect(clampDate(new Date(2026, 5, 10, 9, 0), min, max).getTime()).toBe(min.getTime());
    expect(clampDate(new Date(2026, 5, 20, 18, 0), min, max).getTime()).toBe(max.getTime());
    // Inverted bounds do not crash or force an invalid timestamp.
    const unchanged = new Date(2026, 5, 15, 12, 0);
    expect(clampDate(unchanged, max, min).getTime()).toBe(unchanged.getTime());
  });

  it("builds 7-column calendar grids with exact month lengths", () => {
    const feb2028 = calendarWeeks(2028, 1);
    expect(feb2028.every((week) => week.length === 7)).toBe(true);
    expect(feb2028.flat().filter((day) => day !== null)).toEqual(
      Array.from({ length: 29 }, (_, index) => index + 1),
    );
  });

  it("parses and emits Compose UTC-midnight calendar dates and local hourAndMinute instants", () => {
    const now = () => new Date(2026, 3, 12, 10, 30);
    expect(parseComposeInitialDate(null, "date", now)).toEqual({
      selected: null,
      viewDate: new Date(2026, 3, 12, 10, 30),
    });
    expect(parseComposeInitialDate("bad", "hourAndMinute", now)).toEqual({
      selected: null,
      viewDate: new Date(2026, 3, 12, 10, 30),
    });

    const parsedDate = parseComposeInitialDate("2026-09-16T00:00:00.000Z", "date", now);
    expect(parsedDate.selected?.getFullYear()).toBe(2026);
    expect(parsedDate.selected?.getMonth()).toBe(8);
    expect(parsedDate.selected?.getDate()).toBe(16);
    expect(toComposeSelectedDate(parsedDate.selected!, "date").toISOString()).toBe(
      "2026-09-16T00:00:00.000Z",
    );

    const instant = new Date(2026, 8, 16, 21, 45, 0, 0);
    const parsedTime = parseComposeInitialDate(instant.toISOString(), "hourAndMinute", now);
    expect(parsedTime.selected?.getTime()).toBe(instant.getTime());
    expect(toComposeSelectedDate(parsedTime.selected!, "hourAndMinute").getTime()).toBe(
      instant.getTime(),
    );
  });
});
