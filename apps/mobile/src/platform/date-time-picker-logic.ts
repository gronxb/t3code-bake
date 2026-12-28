export type DayPeriod = "am" | "pm";

export interface CalendarMonth {
  readonly year: number;
  readonly month: number;
}

export interface DateTimePickerEvent {
  readonly type: "set";
  readonly nativeEvent: {
    readonly timestamp: number;
  };
}

export function createSetEvent(selected: Date): DateTimePickerEvent {
  return {
    type: "set",
    nativeEvent: { timestamp: selected.getTime() },
  };
}

export function isValidDate(value: Date | null | undefined): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

export function validDate(value: Date | null | undefined, fallback?: () => Date): Date {
  if (isValidDate(value)) return new Date(value.getTime());
  return fallback ? new Date(fallback().getTime()) : new Date();
}

export function daysInMonth(year: number, month: number): number {
  // A time zone can skip the month's last day. The calendar still has that cell.
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

export function clampDate(value: Date, minimumDate?: Date, maximumDate?: Date): Date {
  const min = isValidDate(minimumDate) ? minimumDate.getTime() : null;
  const max = isValidDate(maximumDate) ? maximumDate.getTime() : null;
  let timestamp = value.getTime();
  if (min !== null && max !== null && min > max) return new Date(timestamp);
  if (min !== null && timestamp < min) timestamp = min;
  if (max !== null && timestamp > max) timestamp = max;
  return new Date(timestamp);
}

export function isCalendarDayDisabled(
  year: number,
  month: number,
  day: number,
  minimumDate?: Date,
  maximumDate?: Date,
): boolean {
  const startOfDay = new Date(year, month, day);
  if (startOfDay.getDate() !== day) return true;
  const min = isValidDate(minimumDate) ? minimumDate.getTime() : null;
  const max = isValidDate(maximumDate) ? maximumDate.getTime() : null;
  if (min !== null && max !== null && min > max) return false;
  // Local 23:59 can be missing or occur twice. Compare to the next day's start.
  if (min !== null && new Date(year, month, day + 1).getTime() <= min) return true;
  return max !== null && startOfDay.getTime() > max;
}

export function isMonthBeforeMinimum(year: number, month: number, minimumDate?: Date): boolean {
  if (!isValidDate(minimumDate)) return false;
  return new Date(year, month + 1, 1).getTime() <= minimumDate.getTime();
}

export function isMonthAfterMaximum(year: number, month: number, maximumDate?: Date): boolean {
  if (!isValidDate(maximumDate)) return false;
  const startOfMonth = new Date(year, month, 1, 0, 0, 0, 0).getTime();
  return startOfMonth > maximumDate.getTime();
}

export function shiftMonth(year: number, month: number, deltaMonths: number): CalendarMonth {
  const total = year * 12 + month + deltaMonths;
  return {
    year: Math.floor(total / 12),
    month: ((total % 12) + 12) % 12,
  };
}

export function shiftYearClamped(
  year: number,
  month: number,
  deltaYears: number,
  minimumDate?: Date,
  maximumDate?: Date,
): CalendarMonth {
  let nextYear = year + deltaYears;
  let nextMonth = month;
  const min = isValidDate(minimumDate) ? minimumDate : null;
  const max = isValidDate(maximumDate) ? maximumDate : null;
  if (min !== null && max !== null && min.getTime() > max.getTime()) {
    return { year: nextYear, month: nextMonth };
  }
  if (min !== null && isMonthBeforeMinimum(nextYear, nextMonth, min)) {
    nextYear = min.getFullYear();
    nextMonth = min.getMonth();
  }
  if (max !== null && isMonthAfterMaximum(nextYear, nextMonth, max)) {
    nextYear = max.getFullYear();
    nextMonth = max.getMonth();
  }
  return { year: nextYear, month: nextMonth };
}

/** Updates only the local calendar date, clamping day to the target month's length and keeping time. */
export function withCalendarDate(base: Date, year: number, month: number, day: number): Date {
  const clampedDay = Math.min(Math.max(1, day), daysInMonth(year, month));
  const next = new Date(base.getTime());
  // Setting even the same date can move a repeated hour to its first occurrence.
  if (year === base.getFullYear() && month === base.getMonth() && clampedDay === base.getDate()) {
    return next;
  }
  next.setFullYear(year, month, clampedDay);
  if (next.getDate() === clampedDay) return next;
  // The requested hour was missing at the end of the selected day.
  next.setHours(12, 0);
  next.setFullYear(year, month, clampedDay);
  if (next.getDate() !== clampedDay) return new Date(base.getTime());
  return timeOnDay(next, base.getHours(), base.getMinutes());
}

/** Updates local hour and minute while preserving the base date's calendar day, seconds, and ms. */
export function withLocalTime(base: Date, hours: number, minutes: number): Date {
  const normalizedHours = ((hours % 24) + 24) % 24;
  const normalizedMinutes = ((minutes % 60) + 60) % 60;
  // Try the selected UTC offset first. setHours alone picks the first occurrence of a repeated hour.
  const delta = (normalizedHours - base.getHours()) * 60 + normalizedMinutes - base.getMinutes();
  const next = new Date(base.getTime() + delta * 60_000);
  if (next.getTimezoneOffset() !== base.getTimezoneOffset()) {
    next.setTime(base.getTime());
    next.setHours(normalizedHours, normalizedMinutes);
  }
  return next;
}

export function from24Hour(hour24: number): {
  readonly hour12: number;
  readonly period: DayPeriod;
} {
  const normalized = ((hour24 % 24) + 24) % 24;
  return {
    hour12: normalized % 12 === 0 ? 12 : normalized % 12,
    period: normalized >= 12 ? "pm" : "am",
  };
}

export function to24Hour(hour12: number, period: DayPeriod): number {
  const normalized = ((hour12 % 12) + 12) % 12;
  return period === "pm" ? normalized + 12 : normalized;
}

export function stepLocalHour(base: Date, delta: number, is24Hour: boolean): Date {
  const cycle = is24Hour ? 24 : 12;
  const first = !is24Hour && base.getHours() >= 12 ? 12 : 0;
  // A missing local hour normalizes forward, which would trap a backward step after a clock change.
  for (let i = 0; i < cycle; i++) {
    const index = base.getHours() + delta + i * Math.sign(delta);
    const hour = first + (((index % cycle) + cycle) % cycle);
    const next = withLocalTime(base, hour, base.getMinutes());
    if (
      next.getHours() === hour &&
      next.getMinutes() === base.getMinutes() &&
      sameCalendarDay(base, next)
    ) {
      return next;
    }
  }
  return new Date(base.getTime());
}

export function stepLocalMinute(base: Date, delta: number): Date {
  // A clock change can leave only part of this hour available to the minute wheel.
  for (let i = 0; i < 60; i++) {
    const minute = base.getMinutes() + delta + i * Math.sign(delta);
    const next = withLocalTime(base, base.getHours(), minute);
    if (
      next.getHours() === base.getHours() &&
      next.getMinutes() === ((minute % 60) + 60) % 60 &&
      sameCalendarDay(base, next)
    )
      return next;
  }
  return new Date(base.getTime());
}

// If the clock jumps straight to tomorrow, use the last available hour at the chosen minute.
export function timeOnDay(day: Date, hour: number, minute: number): Date {
  for (let earlier = 0; earlier < 24; earlier++) {
    const next = withLocalTime(day, hour - earlier, minute);
    if (sameCalendarDay(day, next)) return next;
  }
  return new Date(day.getTime());
}

export function withDayPeriod(base: Date, period: DayPeriod): Date {
  const { hour12 } = from24Hour(base.getHours());
  return timeOnDay(base, to24Hour(hour12, period), base.getMinutes());
}

export function sameCalendarDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

export function calendarWeeks(
  year: number,
  month: number,
): ReadonlyArray<ReadonlyArray<number | null>> {
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const totalDays = daysInMonth(year, month);
  const cells: Array<number | null> = [];
  for (let index = 0; index < firstWeekday; index += 1) cells.push(null);
  for (let day = 1; day <= totalDays; day += 1) cells.push(day);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: Array<ReadonlyArray<number | null>> = [];
  for (let offset = 0; offset < cells.length; offset += 7) {
    weeks.push(cells.slice(offset, offset + 7));
  }
  return weeks;
}

/**
 * Compose calendars exchange UTC-midnight dates (`snoozeDateToPickerDate`), whereas Compose clocks
 * exchange real instants read in local time.
 */
export function parseComposeInitialDate(
  initialDate: string | null,
  displayedComponents: "date" | "hourAndMinute",
  now: () => Date = () => new Date(),
): { readonly selected: Date | null; readonly viewDate: Date } {
  if (initialDate !== null && initialDate.trim() !== "") {
    const parsed = new Date(initialDate);
    if (isValidDate(parsed)) {
      if (displayedComponents === "date") {
        // Noon local avoids midnight DST gaps while representing the exact UTC calendar day locally.
        const localCalendarDate = new Date(
          parsed.getUTCFullYear(),
          parsed.getUTCMonth(),
          parsed.getUTCDate(),
          12,
          0,
          0,
          0,
        );
        if (localCalendarDate.getDate() !== parsed.getUTCDate()) {
          return {
            selected: null,
            viewDate: new Date(parsed.getUTCFullYear(), parsed.getUTCMonth(), 1, 12),
          };
        }
        return { selected: localCalendarDate, viewDate: localCalendarDate };
      }
      return { selected: parsed, viewDate: parsed };
    }
  }
  return { selected: null, viewDate: validDate(now()) };
}

export function toComposeSelectedDate(
  picked: Date,
  displayedComponents: "date" | "hourAndMinute",
): Date {
  if (displayedComponents === "date") {
    return new Date(Date.UTC(picked.getFullYear(), picked.getMonth(), picked.getDate()));
  }
  return new Date(picked.getTime());
}

export function systemUses24Hour(locale: string): boolean {
  return new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 === false;
}

export function weekdayLabels(locale: string): ReadonlyArray<string> {
  // 2024-01-07 is a Sunday with no DST transitions.
  return Array.from({ length: 7 }, (_, index) =>
    new Date(2024, 0, 7 + index, 12).toLocaleDateString(locale, { weekday: "narrow" }),
  );
}

export function monthYearLabel(year: number, month: number, locale: string): string {
  return new Date(year, month, 1, 12).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
  });
}

export function dayPeriodLabels(locale: string): { readonly am: string; readonly pm: string } {
  const extract = (hour: number, fallback: string) => {
    const part = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      hour12: true,
    })
      .formatToParts(new Date(2000, 0, 1, hour, 0))
      .find((entry) => entry.type === "dayPeriod");
    return part?.value || fallback;
  };
  return { am: extract(9, "AM"), pm: extract(21, "PM") };
}

export function formatPickerPreview(
  date: Date,
  mode: "date" | "time",
  locale: string,
  use24Hour: boolean,
): string {
  if (mode === "date") {
    return date.toLocaleDateString(locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }
  return date.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: use24Hour ? "h23" : "h12",
  });
}
