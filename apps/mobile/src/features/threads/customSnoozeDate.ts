import { timeOnDay, withCalendarDate } from "../../platform/date-time-picker-logic";

/** Compose calendars exchange calendar days at UTC midnight, not local instants. */
export function snoozeDateToPickerDate(date: Date): string {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).toISOString();
}

export function applySnoozePickerDate(date: Date, selected: Date): Date {
  return withCalendarDate(
    date,
    selected.getUTCFullYear(),
    selected.getUTCMonth(),
    selected.getUTCDate(),
  );
}

export function applySnoozePickerTime(date: Date, selected: Date): Date {
  return withSnoozeTime(date, { hours: selected.getHours(), minutes: selected.getMinutes() });
}

/** Format the segment labels without changing the device's hour-cycle setting. */
export function snoozePickerLabels(date: Date, locale: string, is24Hour: boolean) {
  return {
    date: date.toLocaleDateString(locale, { month: "short", day: "numeric" }),
    time: date.toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
      hourCycle: is24Hour ? "h23" : "h12",
    }),
  };
}

const DAY_CHOICES = 366;

/** The days that a wheel offers, from the day of `today` on. The value is the distance in days. */
export function snoozeDayChoices(today: Date, locale: string) {
  const format = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const choices: { value: number; label: string }[] = [];
  for (let value = 0; value < DAY_CHOICES; value++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + value, 12);
    if (snoozeDayOf(day, today) === value) choices.push({ value, label: format.format(day) });
  }
  return choices;
}

export function snoozeDayOf(date: Date, today: Date): number {
  const utcDay = (day: Date) => Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  return Math.round((utcDay(date) - utcDay(today)) / 86_400_000);
}

export function withSnoozeDay(date: Date, today: Date, day: number): Date {
  const selected = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + day));
  return applySnoozePickerDate(date, selected);
}

/** A missing hour moves forward unless that would change the selected date. */
export function withSnoozeTime(date: Date, time: { hours?: number; minutes?: number }): Date {
  const next = timeOnDay(date, time.hours ?? date.getHours(), time.minutes ?? date.getMinutes());
  next.setUTCSeconds(0, 0);
  return next;
}

export function snoozeHourLabel(hour: number, locale: string): string {
  return new Date(2000, 0, 1, hour).toLocaleTimeString(locale, { hour: "numeric" });
}
