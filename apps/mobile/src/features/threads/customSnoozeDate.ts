/** Compose calendars exchange calendar days at UTC midnight, not local instants. */
export function snoozeDateToPickerDate(date: Date): string {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).toISOString();
}

export function applySnoozePickerDate(date: Date, selected: Date): Date {
  const next = new Date(date);
  next.setFullYear(selected.getUTCFullYear(), selected.getUTCMonth(), selected.getUTCDate());
  return next;
}

export function applySnoozePickerTime(date: Date, selected: Date): Date {
  const next = new Date(date);
  next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
  return next;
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
  return Array.from({ length: DAY_CHOICES }, (_, value) => ({
    value,
    label: new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + value,
    ).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" }),
  }));
}

export function snoozeDayOf(date: Date, today: Date): number {
  const utcDay = (day: Date) => Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  return Math.round((utcDay(date) - utcDay(today)) / 86_400_000);
}

export function withSnoozeDay(date: Date, today: Date, day: number): Date {
  const next = new Date(date);
  next.setFullYear(today.getFullYear(), today.getMonth(), today.getDate() + day);
  return next;
}

/** A clock change can skip the chosen hour; the date then shows the next one that exists. */
export function withSnoozeTime(date: Date, time: { hours?: number; minutes?: number }): Date {
  const next = new Date(date);
  next.setHours(time.hours ?? date.getHours(), time.minutes ?? date.getMinutes(), 0, 0);
  return next;
}

export function snoozeHourLabel(hour: number, locale: string): string {
  return new Date(2000, 0, 1, hour).toLocaleTimeString(locale, { hour: "numeric" });
}
