import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DateTimePicker as ComposeDateTimePicker } from "./compose";
import { DateTimePicker, type DateTimePickerProps } from "./date-time-picker";
import {
  applySnoozePickerDate,
  applySnoozePickerTime,
  snoozeDateToPickerDate,
} from "../features/threads/customSnoozeDate";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom omits Element.prototype.checkVisibility, which @bake-native/core's modal focus trap calls.
  if (typeof Element !== "undefined" && typeof Element.prototype.checkVisibility !== "function") {
    Element.prototype.checkVisibility = () => true;
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllEnvs();
  container.remove();
  document.body.innerHTML = "";
});

function renderPicker(props: DateTimePickerProps) {
  act(() => root.render(<DateTimePicker {...props} />));
}

function byTestId(id: string): HTMLElement {
  const element = document.body.querySelector<HTMLElement>(`[data-testid="${id}"], [id="${id}"]`);
  if (!element) throw new Error(`Missing element: ${id}`);
  return element;
}

function queryTestId(id: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${id}"], [id="${id}"]`);
}

function click(element: HTMLElement) {
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("DateTimePicker dialog workflows", () => {
  it("does not render the next day twice when a date was skipped", () => {
    vi.stubEnv("TZ", "Pacific/Apia");
    const onValueChange = vi.fn();
    renderPicker({
      value: new Date(2011, 11, 29, 12),
      mode: "date",
      display: "default",
      onDismiss: vi.fn(),
      onValueChange,
    });
    expect(queryTestId("date-picker-day-2011-12-30")).toBeNull();
    click(byTestId("date-picker-day-2011-12-31"));
    click(byTestId("date-picker-confirm"));
    expect(onValueChange.mock.calls[0]?.[1]).toEqual(new Date(2011, 11, 31, 12));
  });

  it("cancels time edits via Cancel, backdrop press, and Escape without calling onValueChange", () => {
    const initial = new Date(2026, 8, 16, 9, 30, 15, 250);
    const onDismiss = vi.fn();
    const onValueChange = vi.fn();

    renderPicker({
      value: initial,
      mode: "time",
      display: "default",
      is24Hour: true,
      onDismiss,
      onValueChange,
    });

    click(byTestId("time-picker-hour-inc"));
    click(byTestId("time-picker-minute-inc"));
    expect(byTestId("time-picker-hour-value").textContent).toBe("10");
    expect(byTestId("time-picker-minute-value").textContent).toBe("31");
    expect(onValueChange).not.toHaveBeenCalled();

    // Pressing Cancel twice only dismisses once and preserves the caller's selection.
    click(byTestId("date-picker-cancel"));
    click(byTestId("date-picker-cancel"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onValueChange).not.toHaveBeenCalled();

    // Backdrop press also cancels cleanly.
    const onBackdropDismiss = vi.fn();
    act(() => root.unmount());
    root = createRoot(container);
    renderPicker({
      value: initial,
      mode: "time",
      display: "default",
      is24Hour: true,
      onDismiss: onBackdropDismiss,
      onValueChange,
    });
    click(byTestId("time-picker-hour-inc"));
    click(byTestId("date-picker-backdrop"));
    expect(onBackdropDismiss).toHaveBeenCalledTimes(1);
    expect(onValueChange).not.toHaveBeenCalled();

    // Escape triggers modal onRequestClose and cancels without mutating value.
    const onEscapeDismiss = vi.fn();
    act(() => root.unmount());
    root = createRoot(container);
    renderPicker({
      value: initial,
      mode: "time",
      display: "default",
      is24Hour: true,
      onDismiss: onEscapeDismiss,
      onValueChange,
    });
    const minuteInc = byTestId("time-picker-minute-inc");
    click(minuteInc);
    act(() => {
      minuteInc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onEscapeDismiss).toHaveBeenCalledTimes(1);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("commits time edits on OK, preserves calendar date and seconds, and keeps draft across same-timestamp re-renders", () => {
    const initial = new Date(2026, 9, 22, 9, 5, 42, 125);
    const initialTime = initial.getTime();
    const onDismiss = vi.fn();
    const onValueChange = vi.fn();

    renderPicker({
      value: initial,
      mode: "time",
      display: "default",
      is24Hour: true,
      onDismiss,
      onValueChange,
    });

    click(byTestId("time-picker-hour-inc"));
    click(byTestId("time-picker-minute-inc"));

    // Parent re-renders with a freshly allocated Date of the same timestamp (as SettingsScheduledTasksRouteScreen does).
    renderPicker({
      value: new Date(initialTime),
      mode: "time",
      display: "default",
      is24Hour: true,
      onDismiss,
      onValueChange,
    });

    expect(byTestId("time-picker-hour-value").textContent).toBe("10");
    expect(byTestId("time-picker-minute-value").textContent).toBe("06");

    click(byTestId("date-picker-confirm"));
    // A stray cancel after confirm must not also dismiss.
    click(byTestId("date-picker-cancel"));

    expect(onDismiss).not.toHaveBeenCalled();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    const [event, selected] = onValueChange.mock.calls[0] as [
      { type: string; nativeEvent: { timestamp: number } },
      Date,
    ];
    expect(event).toEqual({ type: "set", nativeEvent: { timestamp: selected.getTime() } });
    expect([
      selected.getFullYear(),
      selected.getMonth(),
      selected.getDate(),
      selected.getHours(),
      selected.getMinutes(),
      selected.getSeconds(),
      selected.getMilliseconds(),
    ]).toEqual([2026, 9, 22, 10, 6, 42, 125]);
    // Input Date is never mutated.
    expect(initial.getTime()).toBe(initialTime);
  });

  it("emits onValueChange when confirming without edits so dialog callers close cleanly", () => {
    const initial = new Date(2026, 9, 22, 9, 0);
    const onValueChange = vi.fn();

    renderPicker({
      value: initial,
      mode: "time",
      display: "default",
      is24Hour: true,
      onValueChange,
    });

    click(byTestId("date-picker-confirm"));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0]?.[1]?.getTime()).toBe(initial.getTime());
  });

  it("browses months without discarding the selected date and preserves time-of-day when picking a day", () => {
    const initial = new Date(2026, 5, 15, 14, 35, 22, 456);
    const onDismiss = vi.fn();
    const onValueChange = vi.fn();

    renderPicker({
      value: initial,
      mode: "date",
      display: "default",
      onDismiss,
      onValueChange,
    });

    // Browsing to July without picking a day does not alter the draft selection.
    click(byTestId("date-picker-next-month"));
    expect(queryTestId("date-picker-day-2026-07-20")).not.toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();

    // Selecting July 20 and confirming preserves 14:35:22.456.
    click(byTestId("date-picker-day-2026-07-20"));
    expect(onValueChange).not.toHaveBeenCalled();
    click(byTestId("date-picker-confirm"));

    expect(onDismiss).not.toHaveBeenCalled();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    const selected = onValueChange.mock.calls[0]?.[1] as Date;
    expect([
      selected.getFullYear(),
      selected.getMonth(),
      selected.getDate(),
      selected.getHours(),
      selected.getMinutes(),
      selected.getSeconds(),
      selected.getMilliseconds(),
    ]).toEqual([2026, 6, 20, 14, 35, 22, 456]);
  });

  it("preserves the original date if the user browses another month and taps OK without picking a day", () => {
    const initial = new Date(2026, 0, 31, 8, 15);
    const onValueChange = vi.fn();

    renderPicker({
      value: initial,
      mode: "date",
      display: "default",
      onValueChange,
    });

    click(byTestId("date-picker-next-month"));
    expect(queryTestId("date-picker-day-2026-02-28")).not.toBeNull();
    expect(queryTestId("date-picker-day-2026-02-29")).toBeNull();

    click(byTestId("date-picker-confirm"));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0]?.[1]?.getTime()).toBe(initial.getTime());
  });
});

describe("DateTimePicker inline spinner workflows", () => {
  it("emits immediately without modal buttons and keeps fixed_time on a DST spring-forward day", () => {
    vi.stubEnv("TZ", "America/New_York");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-08T12:00:00-04:00"));
    try {
      const onDismiss = vi.fn();
      const changes: Date[] = [];

      function Controlled() {
        const [value, setValue] = useState(() => new Date(2000, 0, 1, 2, 29, 0, 0));
        return (
          <DateTimePicker
            value={value}
            mode="time"
            display="spinner"
            is24Hour
            onDismiss={onDismiss}
            onValueChange={(_, selected) => {
              changes.push(selected);
              setValue(selected);
            }}
          />
        );
      }

      act(() => root.render(<Controlled />));
      expect(queryTestId("date-picker-confirm")).toBeNull();
      expect(queryTestId("date-picker-cancel")).toBeNull();

      click(byTestId("time-picker-minute-inc"));
      expect(onDismiss).not.toHaveBeenCalled();
      expect(changes).toHaveLength(1);
      expect([
        changes[0]!.getFullYear(),
        changes[0]!.getMonth(),
        changes[0]!.getDate(),
        changes[0]!.getHours(),
        changes[0]!.getMinutes(),
      ]).toEqual([2000, 0, 1, 2, 30]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });
});

describe("DateTimePicker boundaries", () => {
  it("handles month-length, leap-year, and year-rollover calendar boundaries", () => {
    const onValueChange = vi.fn();

    // Dec 2026 -> Next wraps to Jan 2027; Jan 2027 -> Prev wraps back to Dec 2026.
    renderPicker({
      value: new Date(2026, 11, 31, 10, 0),
      mode: "date",
      display: "spinner",
      onValueChange,
    });
    click(byTestId("date-picker-next-month"));
    expect(queryTestId("date-picker-day-2027-01-01")).not.toBeNull();
    click(byTestId("date-picker-prev-month"));
    expect(queryTestId("date-picker-day-2026-12-31")).not.toBeNull();

    // Leap year Feb 2028 has 29 days; stepping year to 2029 has 28 days (no Feb 29).
    renderPicker({
      value: new Date(2028, 1, 29, 10, 0),
      mode: "date",
      display: "spinner",
      onValueChange,
    });
    expect(queryTestId("date-picker-day-2028-02-29")).not.toBeNull();
    click(byTestId("date-picker-next-year"));
    expect(queryTestId("date-picker-day-2029-02-28")).not.toBeNull();
    expect(queryTestId("date-picker-day-2029-02-29")).toBeNull();
    click(byTestId("date-picker-day-2029-02-28"));
    const picked = onValueChange.mock.lastCall?.[1] as Date;
    expect([picked.getFullYear(), picked.getMonth(), picked.getDate(), picked.getHours()]).toEqual([
      2029, 1, 28, 10,
    ]);
  });

  it("wraps 24-hour and minute steppers on the same calendar date", () => {
    const changes: Date[] = [];

    function Controlled() {
      const [value, setValue] = useState(() => new Date(2026, 4, 10, 23, 59, 0, 0));
      return (
        <DateTimePicker
          value={value}
          mode="time"
          display="spinner"
          is24Hour
          onValueChange={(_, selected) => {
            changes.push(selected);
            setValue(selected);
          }}
        />
      );
    }

    act(() => root.render(<Controlled />));
    // 23:59 + 1h -> 00:59 on May 10 (does not roll to May 11).
    click(byTestId("time-picker-hour-inc"));
    // 00:59 + 1m -> 00:00 on May 10 (does not roll hour to 01).
    click(byTestId("time-picker-minute-inc"));
    // 00:00 - 1h -> 23:00 on May 10 (does not roll to May 9).
    click(byTestId("time-picker-hour-dec"));
    // 23:00 - 1m -> 23:59 on May 10.
    click(byTestId("time-picker-minute-dec"));

    expect(
      changes.map((d) => [
        d.getFullYear(),
        d.getMonth(),
        d.getDate(),
        d.getHours(),
        d.getMinutes(),
      ]),
    ).toEqual([
      [2026, 4, 10, 0, 59],
      [2026, 4, 10, 0, 0],
      [2026, 4, 10, 23, 0],
      [2026, 4, 10, 23, 59],
    ]);
  });

  it("handles 12-hour midnight, noon, and AM/PM transitions accurately", () => {
    const changes: Date[] = [];

    function Controlled() {
      const [value, setValue] = useState(() => new Date(2026, 4, 10, 0, 15, 0, 0));
      return (
        <DateTimePicker
          value={value}
          mode="time"
          display="spinner"
          is24Hour={false}
          onValueChange={(_, selected) => {
            changes.push(selected);
            setValue(selected);
          }}
        />
      );
    }

    act(() => root.render(<Controlled />));
    expect(byTestId("time-picker-hour-value").textContent).toBe("12");
    expect(byTestId("time-picker-minute-value").textContent).toBe("15");

    // 12:15 AM -> PM => 12:15 (noon).
    click(byTestId("time-picker-period-pm"));
    // 12:15 PM + 1h => 13:15 (1:15 PM).
    click(byTestId("time-picker-hour-inc"));
    // 1:15 PM - 1h => 12:15 (12:15 PM).
    click(byTestId("time-picker-hour-dec"));
    // 12:15 PM -> AM => 00:15 (12:15 AM).
    click(byTestId("time-picker-period-am"));
    // 12:15 AM - 1h => 11:15 AM (stays within AM period).
    click(byTestId("time-picker-hour-dec"));

    expect(changes.map((d) => [d.getHours(), d.getMinutes()])).toEqual([
      [12, 15],
      [13, 15],
      [12, 15],
      [0, 15],
      [11, 15],
    ]);
  });

  it("enforces minimumDate and maximumDate boundaries for both date and time selection", () => {
    const min = new Date(2026, 5, 10, 14, 0);
    const max = new Date(2026, 5, 20, 16, 30);
    const onDateChange = vi.fn();

    renderPicker({
      value: new Date(2026, 5, 15, 9, 0),
      mode: "date",
      display: "spinner",
      minimumDate: min,
      maximumDate: max,
      onValueChange: onDateChange,
    });

    // June 9 and June 21 are completely outside [min, max] and disabled.
    click(byTestId("date-picker-day-2026-06-09"));
    click(byTestId("date-picker-day-2026-06-21"));
    expect(onDateChange).not.toHaveBeenCalled();

    // June 10 is selectable; preserved 09:00 is clamped up to min's 14:00.
    click(byTestId("date-picker-day-2026-06-10"));
    expect(onDateChange).toHaveBeenCalledTimes(1);
    expect(onDateChange.mock.calls[0]?.[1]?.getTime()).toBe(min.getTime());

    // Time mode clamps stepped values into [min, max].
    const onTimeChange = vi.fn();
    renderPicker({
      value: new Date(2026, 5, 10, 14, 0),
      mode: "time",
      display: "spinner",
      is24Hour: true,
      minimumDate: new Date(2026, 5, 10, 14, 0),
      maximumDate: new Date(2026, 5, 10, 16, 0),
      onValueChange: onTimeChange,
    });
    click(byTestId("time-picker-hour-dec"));
    const clamped = onTimeChange.mock.lastCall?.[1] as Date | undefined;
    if (clamped) {
      expect(clamped.getTime()).toBeGreaterThanOrEqual(new Date(2026, 5, 10, 14, 0).getTime());
      expect(clamped.getTime()).toBeLessThanOrEqual(new Date(2026, 5, 10, 16, 0).getTime());
    }
  });

  it("recovers cleanly when given an invalid Date value", () => {
    const onValueChange = vi.fn();

    renderPicker({
      value: new Date(Number.NaN),
      mode: "time",
      display: "default",
      is24Hour: true,
      onValueChange,
    });

    expect(byTestId("time-picker-hour-value").textContent).not.toContain("NaN");
    expect(byTestId("time-picker-minute-value").textContent).not.toContain("NaN");
    click(byTestId("date-picker-confirm"));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(Number.isNaN(onValueChange.mock.calls[0]?.[1]?.getTime())).toBe(false);
  });

  it("blocks edits and confirm when disabled while still allowing cancellation", () => {
    const onDismiss = vi.fn();
    const onValueChange = vi.fn();

    renderPicker({
      value: new Date(2026, 8, 16, 9, 0),
      mode: "time",
      display: "default",
      is24Hour: true,
      disabled: true,
      onDismiss,
      onValueChange,
    });

    click(byTestId("time-picker-hour-inc"));
    click(byTestId("date-picker-confirm"));
    expect(byTestId("time-picker-hour-value").textContent).toBe("09");
    expect(onValueChange).not.toHaveBeenCalled();

    click(byTestId("date-picker-cancel"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("compose DateTimePicker adapter (CustomSnoozeSheet.android)", () => {
  it("shows the local calendar day from UTC-midnight initialDate and emits UTC midnight across timezones", () => {
    for (const zone of ["America/Los_Angeles", "Asia/Seoul"]) {
      vi.stubEnv("TZ", zone);
      try {
        const localDate = new Date(2026, 8, 16, 23, 45, 0, 0);
        const initialDate = snoozeDateToPickerDate(localDate);
        const onDateSelected = vi.fn();

        act(() =>
          root.render(
            <ComposeDateTimePicker
              initialDate={initialDate}
              displayedComponents="date"
              showVariantToggle={false}
              onDateSelected={onDateSelected}
            />,
          ),
        );

        // Displays Sep 16 selected in the local calendar (never shifted to Sep 15 or Sep 17).
        expect(byTestId("date-picker-day-2026-09-16").getAttribute("aria-selected")).toBe("true");
        expect(byTestId("date-picker-day-2026-09-15").getAttribute("aria-selected")).not.toBe(
          "true",
        );

        // Picking Sep 20 emits UTC midnight so applySnoozePickerDate keeps the local time 23:45 on Sep 20.
        click(byTestId("date-picker-day-2026-09-20"));
        expect(onDateSelected).toHaveBeenCalledTimes(1);
        const emitted = onDateSelected.mock.calls[0]?.[0] as Date;
        expect(emitted.toISOString()).toBe("2026-09-20T00:00:00.000Z");

        const applied = applySnoozePickerDate(localDate, emitted);
        expect([
          applied.getFullYear(),
          applied.getMonth(),
          applied.getDate(),
          applied.getHours(),
          applied.getMinutes(),
        ]).toEqual([2026, 8, 20, 23, 45]);

        // Re-rendering with the same frozen initialDate (as SnoozeDateTimePicker does) keeps Sep 20 selected.
        act(() =>
          root.render(
            <ComposeDateTimePicker
              initialDate={initialDate}
              displayedComponents="date"
              showVariantToggle={false}
              onDateSelected={onDateSelected}
            />,
          ),
        );
        expect(byTestId("date-picker-day-2026-09-20").getAttribute("aria-selected")).toBe("true");

        act(() => root.unmount());
        root = createRoot(container);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  it("shows local hourAndMinute from ISO initialDate and emits local time for applySnoozePickerTime", () => {
    const localDate = new Date(2026, 8, 16, 21, 5, 0, 0);
    const initialDate = localDate.toISOString();
    const onDateSelected = vi.fn();

    act(() =>
      root.render(
        <ComposeDateTimePicker
          initialDate={initialDate}
          displayedComponents="hourAndMinute"
          is24Hour={false}
          showVariantToggle={false}
          onDateSelected={onDateSelected}
        />,
      ),
    );

    expect(byTestId("time-picker-hour-value").textContent).toBe("9");
    expect(byTestId("time-picker-minute-value").textContent).toBe("05");
    expect(byTestId("time-picker-period-pm").getAttribute("aria-selected")).toBe("true");

    click(byTestId("time-picker-hour-inc"));
    click(byTestId("time-picker-minute-inc"));

    expect(onDateSelected).toHaveBeenCalledTimes(2);
    const lastEmitted = onDateSelected.mock.lastCall?.[0] as Date;
    const applied = applySnoozePickerTime(localDate, lastEmitted);
    expect([applied.getHours(), applied.getMinutes()]).toEqual([22, 6]);
  });

  it("handles missing (null) and invalid initialDate gracefully without pre-selecting a day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 3, 12, 10, 30, 0, 0));
    try {
      const onDateSelected = vi.fn();

      act(() =>
        root.render(
          <ComposeDateTimePicker
            initialDate={null}
            displayedComponents="date"
            onDateSelected={onDateSelected}
          />,
        ),
      );

      // Opens on current local month (April 2026) with no day selected.
      expect(byTestId("date-picker-day-2026-04-12").getAttribute("aria-selected")).toBe("false");
      expect(onDateSelected).not.toHaveBeenCalled();

      // Picking a day selects it and emits UTC midnight.
      click(byTestId("date-picker-day-2026-04-18"));
      expect(byTestId("date-picker-day-2026-04-18").getAttribute("aria-selected")).toBe("true");
      expect(onDateSelected).toHaveBeenCalledTimes(1);
      expect((onDateSelected.mock.calls[0]![0] as Date).toISOString()).toBe(
        "2026-04-18T00:00:00.000Z",
      );

      // Invalid string in hourAndMinute mode recovers to valid local time without NaN.
      const onTimeSelected = vi.fn();
      act(() =>
        root.render(
          <ComposeDateTimePicker
            initialDate="not-a-valid-date"
            displayedComponents="hourAndMinute"
            is24Hour
            onDateSelected={onTimeSelected}
          />,
        ),
      );
      expect(byTestId("time-picker-hour-value").textContent).toBe("10");
      expect(byTestId("time-picker-minute-value").textContent).toBe("30");
      click(byTestId("time-picker-minute-inc"));
      expect(onTimeSelected).toHaveBeenCalledTimes(1);
      const pickedTime = onTimeSelected.mock.calls[0]?.[0] as Date;
      expect([pickedTime.getHours(), pickedTime.getMinutes()]).toEqual([10, 31]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the edited day when the initial UTC day is reformatted", () => {
    const render = (initialDate: string) =>
      act(() =>
        root.render(
          <ComposeDateTimePicker
            initialDate={initialDate}
            displayedComponents="date"
            onDateSelected={vi.fn()}
          />,
        ),
      );
    render("2026-09-16T00:00:00Z");
    click(byTestId("date-picker-day-2026-09-20"));
    render("2026-09-16T00:00:00.000Z");
    expect(byTestId("date-picker-day-2026-09-20").getAttribute("aria-selected")).toBe("true");
  });

  it("resets selection when initialDate changes and applies elementColors", () => {
    const onDateSelected = vi.fn();
    const colors = {
      selectedDayContainerColor: "rgb(1, 2, 3)",
      selectedDayContentColor: "rgb(250, 251, 252)",
    };

    act(() =>
      root.render(
        <ComposeDateTimePicker
          initialDate="2026-09-16T00:00:00.000Z"
          displayedComponents="date"
          elementColors={colors}
          onDateSelected={onDateSelected}
        />,
      ),
    );
    const sep16 = byTestId("date-picker-day-2026-09-16");
    expect(sep16.getAttribute("aria-selected")).toBe("true");
    expect(sep16.style.backgroundColor).toBe("rgb(1, 2, 3)");

    // Changing initialDate to another month resets the displayed calendar and selection.
    act(() =>
      root.render(
        <ComposeDateTimePicker
          initialDate="2026-10-05T00:00:00.000Z"
          displayedComponents="date"
          elementColors={colors}
          onDateSelected={onDateSelected}
        />,
      ),
    );
    expect(byTestId("date-picker-day-2026-10-05").getAttribute("aria-selected")).toBe("true");
  });
});
