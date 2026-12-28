import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { useFormattingLocale } from "../i18n/formattingLocale";
import {
  calendarWeeks,
  clampDate,
  createSetEvent,
  dayPeriodLabels,
  formatPickerPreview,
  from24Hour,
  isCalendarDayDisabled,
  isMonthAfterMaximum,
  isMonthBeforeMinimum,
  isValidDate,
  monthYearLabel,
  sameCalendarDay,
  shiftMonth,
  shiftYearClamped,
  stepLocalHour,
  stepLocalMinute,
  systemUses24Hour,
  validDate,
  weekdayLabels,
  withCalendarDate,
  withDayPeriod,
  type CalendarMonth,
  type DateTimePickerEvent,
  type DayPeriod,
} from "./date-time-picker-logic";
import { Platform } from "./host-platform";
import { Modal } from "./modal";
import { Pressable, Text, View } from "./views";

export type { DateTimePickerEvent } from "./date-time-picker-logic";

export interface DateTimePickerProps {
  readonly value: Date;
  readonly mode: "date" | "time";
  readonly display?: string;
  readonly minimumDate?: Date;
  readonly maximumDate?: Date;
  readonly is24Hour?: boolean;
  readonly disabled?: boolean;
  readonly onDismiss?: () => void;
  readonly onValueChange?: (event: DateTimePickerEvent, selected: Date) => void;
}

export interface InlineDateTimePickerProps {
  readonly mode: "date" | "time";
  readonly selected: Date | null;
  readonly viewDate: Date;
  readonly minimumDate?: Date;
  readonly maximumDate?: Date;
  readonly is24Hour?: boolean;
  readonly disabled?: boolean;
  readonly elementColors?: Readonly<Record<string, string>>;
  readonly onSelect: (selected: Date) => void;
}

function dayTestId(year: number, month: number, day: number): string {
  return `date-picker-day-${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function InlineDateTimePicker(props: InlineDateTimePickerProps) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const use24Hour = props.is24Hour ?? systemUses24Hour(locale);
  const colors = props.elementColors;
  const viewKey = `${props.viewDate.getFullYear()}-${props.viewDate.getMonth()}`;
  const [syncedViewKey, setSyncedViewKey] = useState(viewKey);
  const [visibleMonth, setVisibleMonth] = useState<CalendarMonth>(() => ({
    year: props.viewDate.getFullYear(),
    month: props.viewDate.getMonth(),
  }));
  if (syncedViewKey !== viewKey) {
    setSyncedViewKey(viewKey);
    setVisibleMonth({ year: props.viewDate.getFullYear(), month: props.viewDate.getMonth() });
  }

  const baseDate = props.selected ?? props.viewDate;
  const emit = (candidate: Date) => {
    if (props.disabled) return;
    props.onSelect(clampDate(candidate, props.minimumDate, props.maximumDate));
  };

  if (props.mode === "date") {
    const weeks = calendarWeeks(visibleMonth.year, visibleMonth.month);
    const weekdays = weekdayLabels(locale);
    const prevMonthTarget = shiftMonth(visibleMonth.year, visibleMonth.month, -1);
    const nextMonthTarget = shiftMonth(visibleMonth.year, visibleMonth.month, 1);
    const prevMonthDisabled =
      Boolean(props.disabled) ||
      isMonthBeforeMinimum(prevMonthTarget.year, prevMonthTarget.month, props.minimumDate);
    const nextMonthDisabled =
      Boolean(props.disabled) ||
      isMonthAfterMaximum(nextMonthTarget.year, nextMonthTarget.month, props.maximumDate);
    const prevYearTarget = shiftYearClamped(
      visibleMonth.year,
      visibleMonth.month,
      -1,
      props.minimumDate,
      props.maximumDate,
    );
    const nextYearTarget = shiftYearClamped(
      visibleMonth.year,
      visibleMonth.month,
      1,
      props.minimumDate,
      props.maximumDate,
    );
    const prevYearDisabled =
      Boolean(props.disabled) ||
      (prevYearTarget.year === visibleMonth.year && prevYearTarget.month === visibleMonth.month);
    const nextYearDisabled =
      Boolean(props.disabled) ||
      (nextYearTarget.year === visibleMonth.year && nextYearTarget.month === visibleMonth.month);
    const today = new Date();
    const navTextStyle = colors?.navigationContentColor
      ? { color: colors.navigationContentColor }
      : undefined;

    return (
      <View
        className="w-full gap-2 px-3 py-2"
        style={colors?.containerColor ? { backgroundColor: colors.containerColor } : undefined}
      >
        <View className="flex-row items-center justify-between gap-1">
          <View className="flex-row items-center gap-1">
            <Pressable
              testID="date-picker-prev-year"
              accessibilityRole="button"
              accessibilityLabel={`${gt`Previous`} ${visibleMonth.year - 1}`}
              disabled={prevYearDisabled}
              onPress={() => setVisibleMonth(prevYearTarget)}
              className={`flex min-h-10 min-w-9 items-center justify-center rounded-full active:opacity-70 ${prevYearDisabled ? "opacity-35" : ""}`}
            >
              <Text className="font-t3-medium text-sm text-foreground" style={navTextStyle}>
                «
              </Text>
            </Pressable>
            <Pressable
              testID="date-picker-prev-month"
              accessibilityRole="button"
              accessibilityLabel={gt`Previous`}
              disabled={prevMonthDisabled}
              onPress={() => setVisibleMonth(prevMonthTarget)}
              className={`flex min-h-10 min-w-9 items-center justify-center rounded-full active:opacity-70 ${prevMonthDisabled ? "opacity-35" : ""}`}
            >
              <Text className="font-t3-medium text-base text-foreground" style={navTextStyle}>
                ‹
              </Text>
            </Pressable>
          </View>
          <Text
            testID="date-picker-month-label"
            className="min-w-0 flex-1 text-center font-t3-medium text-sm text-foreground"
            style={colors?.subheadContentColor ? { color: colors.subheadContentColor } : undefined}
          >
            {monthYearLabel(visibleMonth.year, visibleMonth.month, locale)}
          </Text>
          <View className="flex-row items-center gap-1">
            <Pressable
              testID="date-picker-next-month"
              accessibilityRole="button"
              accessibilityLabel={gt`Next`}
              disabled={nextMonthDisabled}
              onPress={() => setVisibleMonth(nextMonthTarget)}
              className={`flex min-h-10 min-w-9 items-center justify-center rounded-full active:opacity-70 ${nextMonthDisabled ? "opacity-35" : ""}`}
            >
              <Text className="font-t3-medium text-base text-foreground" style={navTextStyle}>
                ›
              </Text>
            </Pressable>
            <Pressable
              testID="date-picker-next-year"
              accessibilityRole="button"
              accessibilityLabel={`${gt`Next`} ${visibleMonth.year + 1}`}
              disabled={nextYearDisabled}
              onPress={() => setVisibleMonth(nextYearTarget)}
              className={`flex min-h-10 min-w-9 items-center justify-center rounded-full active:opacity-70 ${nextYearDisabled ? "opacity-35" : ""}`}
            >
              <Text className="font-t3-medium text-sm text-foreground" style={navTextStyle}>
                »
              </Text>
            </Pressable>
          </View>
        </View>

        <View className="flex-row">
          {weekdays.map((label, index) => (
            <View key={index} className="flex-1 items-center py-1">
              <Text
                className="text-xs text-foreground-muted"
                style={
                  colors?.weekdayContentColor ? { color: colors.weekdayContentColor } : undefined
                }
              >
                {label}
              </Text>
            </View>
          ))}
        </View>

        <View className="gap-1">
          {weeks.map((week, weekIndex) => (
            <View key={weekIndex} className="flex-row">
              {week.map((day, dayIndex) => {
                if (day === null) {
                  return <View key={`empty-${dayIndex}`} className="h-10 flex-1" />;
                }
                const cellDate = new Date(visibleMonth.year, visibleMonth.month, day, 12);
                if (cellDate.getDate() !== day) {
                  return <View key={day} className="h-10 flex-1" />;
                }
                const isSelected =
                  props.selected !== null && sameCalendarDay(props.selected, cellDate);
                const isToday = sameCalendarDay(today, cellDate);
                const isOutOfRange =
                  Boolean(props.disabled) ||
                  isCalendarDayDisabled(
                    visibleMonth.year,
                    visibleMonth.month,
                    day,
                    props.minimumDate,
                    props.maximumDate,
                  );
                const dayLabel = cellDate.toLocaleDateString(locale, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                });
                return (
                  <View key={day} className="flex-1 items-center justify-center">
                    <Pressable
                      testID={dayTestId(visibleMonth.year, visibleMonth.month, day)}
                      accessibilityRole="button"
                      accessibilityLabel={dayLabel}
                      accessibilityState={{ selected: isSelected, disabled: isOutOfRange }}
                      disabled={isOutOfRange}
                      onPress={() =>
                        emit(withCalendarDate(baseDate, visibleMonth.year, visibleMonth.month, day))
                      }
                      className={`flex h-9 w-9 items-center justify-center rounded-full active:opacity-70 ${
                        isSelected
                          ? "bg-primary"
                          : isToday
                            ? "border border-primary"
                            : "bg-transparent"
                      } ${isOutOfRange ? "opacity-35" : ""}`}
                      style={[
                        isSelected && colors?.selectedDayContainerColor
                          ? { backgroundColor: colors.selectedDayContainerColor }
                          : undefined,
                        !isSelected && isToday && colors?.todayDateBorderColor
                          ? { borderColor: colors.todayDateBorderColor }
                          : undefined,
                      ]}
                    >
                      <Text
                        className={`text-sm tabular-nums ${
                          isSelected
                            ? "font-t3-medium text-primary-foreground"
                            : isToday
                              ? "font-t3-medium text-primary-text"
                              : "text-foreground"
                        }`}
                        style={
                          isSelected
                            ? colors?.selectedDayContentColor
                              ? { color: colors.selectedDayContentColor }
                              : undefined
                            : isToday
                              ? colors?.todayContentColor
                                ? { color: colors.todayContentColor }
                                : undefined
                              : colors?.dayContentColor
                                ? { color: colors.dayContentColor }
                                : undefined
                        }
                      >
                        {String(day)}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </View>
    );
  }

  const hours24 = baseDate.getHours();
  const minutes = baseDate.getMinutes();
  const { hour12, period } = from24Hour(hours24);
  const periods = dayPeriodLabels(locale);
  const displayedHour = use24Hour ? String(hours24).padStart(2, "0") : String(hour12);
  const displayedMinute = String(minutes).padStart(2, "0");
  const pillStyle = colors?.timeSelectorUnselectedContainerColor
    ? { backgroundColor: colors.timeSelectorUnselectedContainerColor }
    : undefined;
  const valueTextStyle = colors?.timeSelectorUnselectedContentColor
    ? { color: colors.timeSelectorUnselectedContentColor }
    : undefined;
  const mutedTextStyle = colors?.titleContentColor
    ? { color: colors.titleContentColor }
    : undefined;

  const setPeriod = (nextPeriod: DayPeriod) => {
    if (props.disabled) return;
    emit(withDayPeriod(baseDate, nextPeriod));
  };

  return (
    <View
      className="w-full items-center gap-3 px-4 py-3"
      style={colors?.containerColor ? { backgroundColor: colors.containerColor } : undefined}
    >
      <View className="flex-row items-center justify-center gap-3">
        <View className="items-center gap-1.5">
          <Text className="text-xs text-foreground-muted" style={mutedTextStyle}>
            {gt`Hours`}
          </Text>
          <Pressable
            testID="time-picker-hour-inc"
            accessibilityRole="button"
            accessibilityLabel={`${gt`Hours`} +`}
            disabled={props.disabled}
            onPress={() => emit(stepLocalHour(baseDate, 1, use24Hour))}
            className={`flex h-10 w-14 items-center justify-center rounded-xl bg-subtle active:opacity-70 ${props.disabled ? "opacity-35" : ""}`}
            style={pillStyle}
          >
            <Text className="font-t3-medium text-lg text-foreground" style={valueTextStyle}>
              +
            </Text>
          </Pressable>
          <View
            className="h-12 w-16 items-center justify-center rounded-xl bg-subtle"
            style={
              colors?.timeSelectorSelectedContainerColor
                ? { backgroundColor: colors.timeSelectorSelectedContainerColor }
                : undefined
            }
          >
            <Text
              testID="time-picker-hour-value"
              className="font-t3-semibold text-2xl tabular-nums text-foreground"
              style={
                colors?.timeSelectorSelectedContentColor
                  ? { color: colors.timeSelectorSelectedContentColor }
                  : undefined
              }
            >
              {displayedHour}
            </Text>
          </View>
          <Pressable
            testID="time-picker-hour-dec"
            accessibilityRole="button"
            accessibilityLabel={`${gt`Hours`} −`}
            disabled={props.disabled}
            onPress={() => emit(stepLocalHour(baseDate, -1, use24Hour))}
            className={`flex h-10 w-14 items-center justify-center rounded-xl bg-subtle active:opacity-70 ${props.disabled ? "opacity-35" : ""}`}
            style={pillStyle}
          >
            <Text className="font-t3-medium text-lg text-foreground" style={valueTextStyle}>
              −
            </Text>
          </Pressable>
        </View>

        <Text
          className="pt-5 font-t3-semibold text-2xl text-foreground"
          style={colors?.headlineContentColor ? { color: colors.headlineContentColor } : undefined}
        >
          :
        </Text>

        <View className="items-center gap-1.5">
          <Text className="text-xs text-foreground-muted" style={mutedTextStyle}>
            {gt`Minutes`}
          </Text>
          <Pressable
            testID="time-picker-minute-inc"
            accessibilityRole="button"
            accessibilityLabel={`${gt`Minutes`} +`}
            disabled={props.disabled}
            onPress={() => emit(stepLocalMinute(baseDate, 1))}
            className={`flex h-10 w-14 items-center justify-center rounded-xl bg-subtle active:opacity-70 ${props.disabled ? "opacity-35" : ""}`}
            style={pillStyle}
          >
            <Text className="font-t3-medium text-lg text-foreground" style={valueTextStyle}>
              +
            </Text>
          </Pressable>
          <View
            className="h-12 w-16 items-center justify-center rounded-xl bg-subtle"
            style={
              colors?.timeSelectorSelectedContainerColor
                ? { backgroundColor: colors.timeSelectorSelectedContainerColor }
                : undefined
            }
          >
            <Text
              testID="time-picker-minute-value"
              className="font-t3-semibold text-2xl tabular-nums text-foreground"
              style={
                colors?.timeSelectorSelectedContentColor
                  ? { color: colors.timeSelectorSelectedContentColor }
                  : undefined
              }
            >
              {displayedMinute}
            </Text>
          </View>
          <Pressable
            testID="time-picker-minute-dec"
            accessibilityRole="button"
            accessibilityLabel={`${gt`Minutes`} −`}
            disabled={props.disabled}
            onPress={() => emit(stepLocalMinute(baseDate, -1))}
            className={`flex h-10 w-14 items-center justify-center rounded-xl bg-subtle active:opacity-70 ${props.disabled ? "opacity-35" : ""}`}
            style={pillStyle}
          >
            <Text className="font-t3-medium text-lg text-foreground" style={valueTextStyle}>
              −
            </Text>
          </Pressable>
        </View>

        {!use24Hour ? (
          <View className="gap-1.5 pt-5">
            {(
              [
                { value: "am", label: periods.am, testID: "time-picker-period-am" },
                { value: "pm", label: periods.pm, testID: "time-picker-period-pm" },
              ] as const
            ).map((option) => {
              const selected = period === option.value;
              return (
                <Pressable
                  key={option.value}
                  testID={option.testID}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessibilityState={{ selected, disabled: Boolean(props.disabled) }}
                  disabled={props.disabled}
                  onPress={() => setPeriod(option.value)}
                  className={`flex h-10 min-w-13 items-center justify-center rounded-xl px-3 active:opacity-70 ${
                    selected ? "bg-primary" : "bg-subtle"
                  } ${props.disabled ? "opacity-35" : ""}`}
                  style={
                    selected && colors?.periodSelectorSelectedContainerColor
                      ? { backgroundColor: colors.periodSelectorSelectedContainerColor }
                      : undefined
                  }
                >
                  <Text
                    className={`font-t3-medium text-sm ${
                      selected ? "text-primary-foreground" : "text-foreground"
                    }`}
                    style={
                      selected
                        ? colors?.periodSelectorSelectedContentColor
                          ? { color: colors.periodSelectorSelectedContentColor }
                          : undefined
                        : colors?.periodSelectorUnselectedContentColor
                          ? { color: colors.periodSelectorUnselectedContentColor }
                          : undefined
                    }
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Date and time picker matching `@expo/ui/community/datetime-picker` workflows across platforms. */
export function DateTimePicker(props: DateTimePickerProps) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const use24Hour = props.is24Hour ?? systemUses24Hour(locale);
  const isInline =
    props.display === "spinner" ||
    props.display === "inline" ||
    (props.display === undefined && Platform.OS === "ios");

  // Compare timestamps rather than Date identity so parent re-renders never wipe in-progress edits.
  const incomingKey = isValidDate(props.value) ? props.value.getTime() : null;
  const [synced, setSynced] = useState<{
    readonly key: number | null;
    readonly mode: "date" | "time";
  }>(() => ({ key: incomingKey, mode: props.mode }));
  const [draft, setDraft] = useState<Date>(() =>
    clampDate(validDate(props.value), props.minimumDate, props.maximumDate),
  );
  if (synced.key !== incomingKey || synced.mode !== props.mode) {
    setSynced({ key: incomingKey, mode: props.mode });
    setDraft(clampDate(validDate(props.value), props.minimumDate, props.maximumDate));
  }

  const effectiveDraft = clampDate(draft, props.minimumDate, props.maximumDate);
  const settledRef = useRef(false);

  const handleDismiss = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    props.onDismiss?.();
  };

  const handleConfirm = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    props.onValueChange?.(createSetEvent(effectiveDraft), effectiveDraft);
  };

  const handleSelect = (next: Date) => {
    setDraft(next);
    if (isInline) {
      props.onValueChange?.(createSetEvent(next), next);
    }
  };

  if (isInline) {
    return (
      <View className="border-t border-border-subtle py-2">
        <InlineDateTimePicker
          mode={props.mode}
          selected={effectiveDraft}
          viewDate={effectiveDraft}
          minimumDate={props.minimumDate}
          maximumDate={props.maximumDate}
          is24Hour={use24Hour}
          disabled={props.disabled}
          onSelect={handleSelect}
        />
      </View>
    );
  }

  return (
    <Modal transparent visible animationType="fade" onRequestClose={handleDismiss}>
      <View
        style={{
          position: "absolute",
          inset: 0,
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
          backgroundColor: "rgba(0, 0, 0, 0.6)",
        }}
      >
        <Pressable
          testID="date-picker-backdrop"
          accessible={false}
          className="flex"
          style={{ position: "absolute", inset: 0 }}
          onPress={handleDismiss}
        />
        <View
          accessibilityRole="dialog"
          className="w-full max-w-[340px] overflow-hidden rounded-[28px] border border-border bg-card"
        >
          <View className="gap-1 border-b border-border-subtle px-6 pt-5 pb-3">
            <Text className="text-xs font-t3-medium text-foreground-muted">
              {props.mode === "date" ? gt`Date` : gt({ context: "time of day" })`Time`}
            </Text>
            <Text testID="date-picker-preview" className="font-t3-semibold text-xl text-foreground">
              {formatPickerPreview(effectiveDraft, props.mode, locale, use24Hour)}
            </Text>
          </View>
          <View className="px-2 py-2">
            <InlineDateTimePicker
              mode={props.mode}
              selected={effectiveDraft}
              viewDate={effectiveDraft}
              minimumDate={props.minimumDate}
              maximumDate={props.maximumDate}
              is24Hour={use24Hour}
              disabled={props.disabled}
              onSelect={handleSelect}
            />
          </View>
          <View className="flex-row items-center justify-end gap-2 px-5 pt-1 pb-4">
            <Pressable
              testID="date-picker-cancel"
              accessibilityRole="button"
              accessibilityLabel={gt`Cancel`}
              onPress={handleDismiss}
              className="flex min-h-10 items-center justify-center rounded-full px-4 active:opacity-70"
            >
              <Text className="font-t3-medium text-sm text-foreground">{gt`Cancel`}</Text>
            </Pressable>
            <Pressable
              testID="date-picker-confirm"
              accessibilityRole="button"
              accessibilityLabel={gt`OK`}
              disabled={props.disabled}
              onPress={handleConfirm}
              className={`flex min-h-10 items-center justify-center rounded-full bg-primary px-5 active:opacity-70 ${props.disabled ? "opacity-50" : ""}`}
            >
              <Text className="font-t3-medium text-sm text-primary-foreground">{gt`OK`}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
