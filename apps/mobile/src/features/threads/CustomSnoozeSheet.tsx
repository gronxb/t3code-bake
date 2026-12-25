import {
  font,
  foregroundStyle,
  frame,
  HStack,
  labelsHidden,
  Picker,
  pickerStyle,
  tag,
  Text,
  VStack,
} from "@bake-native/react/ui/swift-ui";
import {
  localSnoozeDate,
  localSnoozeTime,
  resolveCustomSnooze,
  type CustomSnoozeInput,
} from "@t3tools/client-runtime/state/thread-settled";
import { msg, useGT, useMessages } from "gt-react";
import { useMemo, useState } from "react";

import { NativeThemeHost } from "../../components/ui/NativeThemeHost";
import { Sheet } from "../../components/ui/Sheet";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { View } from "../../platform/views";
import {
  snoozeDayChoices,
  snoozeDayOf,
  snoozeHourLabel,
  withSnoozeDay,
  withSnoozeTime,
} from "./customSnoozeDate";

const durationAmounts = Array.from({ length: 99 }, (_, index) => index + 1);
const modes = [
  { value: "date", label: msg("Date and time") },
  { value: "duration", label: msg("Duration") },
] as const;
const units = [
  { value: "minutes", label: msg("Minutes") },
  { value: "hours", label: msg("Hours") },
  { value: "days", label: msg("Days") },
] as const;

const hours = Array.from({ length: 24 }, (_, index) => index);
const minutes = Array.from({ length: 60 }, (_, index) => index);

export function CustomSnoozeSheet(props: {
  readonly onClose: () => void;
  readonly onSnooze: (snoozedUntil: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { colors } = useControlTheme();
  const [open, setOpen] = useState(true);
  const [today] = useState(() => new Date());
  const days = useMemo(() => snoozeDayChoices(today, locale), [today, locale]);
  const [mode, setMode] = useState<CustomSnoozeInput["mode"]>("date");
  const [date, setDate] = useState(() => new Date(Date.now() + 3_600_000));
  const [amount, setAmount] = useState(2);
  const [unit, setUnit] = useState<"minutes" | "hours" | "days">("hours");
  const [error, setError] = useState<string | null>(null);
  const change = <Value,>(set: (value: Value) => void) => {
    return (value: Value) => {
      set(value);
      setError(null);
    };
  };

  const submit = () => {
    const input: CustomSnoozeInput =
      mode === "date"
        ? { mode, date: localSnoozeDate(date), time: localSnoozeTime(date) }
        : { mode, amount: String(amount), unit };
    const snoozedUntil = resolveCustomSnooze(input, new Date());
    if (!snoozedUntil) {
      setError(
        mode === "date"
          ? gt`Choose a date and time in the future.`
          : gt`Enter a positive duration.`,
      );
      return;
    }
    props.onSnooze(snoozedUntil);
    setOpen(false);
  };

  return (
    <Sheet
      title={gt`Custom snooze`}
      open={open}
      onClose={props.onClose}
      confirm={{
        label: gt({ context: "verb, confirm button" })`Snooze`,
        onPress: submit,
      }}
    >
      <View className="p-4">
        <NativeThemeHost matchContents={{ vertical: true }} style={{ width: "100%" }}>
          <VStack spacing={16} modifiers={[foregroundStyle(colors["--color-foreground"])]}>
            <Picker
              label={gt`Snooze mode`}
              selection={mode}
              onSelectionChange={change(setMode)}
              modifiers={[pickerStyle("segmented")]}
            >
              {modes.map((option) => (
                <Text key={option.value} modifiers={[tag(option.value)]}>
                  {m(option.label)}
                </Text>
              ))}
            </Picker>
            {mode === "date" ? (
              // Engine gap (#1170): no date picker, so its three wheels are made of pickers.
              <HStack spacing={0}>
                <Wheel
                  label={gt`Date`}
                  selection={snoozeDayOf(date, today)}
                  choices={days}
                  onChange={change((day) => setDate(withSnoozeDay(date, today, day)))}
                />
                <Wheel
                  label={gt`Hours`}
                  selection={date.getHours()}
                  choices={hours.map((value) => ({ value, label: snoozeHourLabel(value, locale) }))}
                  onChange={change((value) => setDate(withSnoozeTime(date, { hours: value })))}
                />
                <Wheel
                  label={gt`Minutes`}
                  selection={date.getMinutes()}
                  choices={minutes.map((value) => ({
                    value,
                    label: String(value).padStart(2, "0"),
                  }))}
                  onChange={change((value) => setDate(withSnoozeTime(date, { minutes: value })))}
                />
              </HStack>
            ) : (
              <HStack spacing={0}>
                <Wheel
                  label={gt`Duration amount`}
                  selection={amount}
                  choices={durationAmounts.map((value) => ({ value, label: String(value) }))}
                  onChange={change(setAmount)}
                />
                <Wheel
                  label={gt`Duration unit`}
                  selection={unit}
                  choices={units.map(({ value, label }) => ({ value, label: m(label) }))}
                  onChange={change(setUnit)}
                />
              </HStack>
            )}
            {error ? (
              <Text
                modifiers={[
                  font({ textStyle: "footnote" }),
                  foregroundStyle(colors["--color-danger-foreground"]),
                ]}
              >
                {error}
              </Text>
            ) : null}
          </VStack>
        </NativeThemeHost>
      </View>
    </Sheet>
  );
}

function Wheel<Value extends string | number>(props: {
  readonly label: string;
  readonly selection: Value;
  readonly choices: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onChange: (value: Value) => void;
}) {
  const { colors } = useControlTheme();
  return (
    <Picker
      label={props.label}
      selection={props.selection}
      onSelectionChange={props.onChange}
      modifiers={[
        pickerStyle("wheel"),
        labelsHidden(),
        frame({ minWidth: 0, maxWidth: "infinity", minHeight: 180, maxHeight: 180 }),
      ]}
    >
      {props.choices.map(({ value, label }) => (
        <Text key={value} modifiers={[tag(value), foregroundStyle(colors["--color-foreground"])]}>
          {label}
        </Text>
      ))}
    </Picker>
  );
}
