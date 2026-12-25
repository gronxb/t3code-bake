import { AbsentPart } from "./absent/AbsentPart";

/** Not in this version: the system's date and time dialog. */
export function DateTimePicker(_props: {
  readonly value: Date;
  readonly mode: "date" | "time";
  readonly display?: string;
  readonly onDismiss?: () => void;
  readonly onValueChange?: (event: unknown, selected: Date) => void;
}) {
  return <AbsentPart name="Choosing a date or time" />;
}
