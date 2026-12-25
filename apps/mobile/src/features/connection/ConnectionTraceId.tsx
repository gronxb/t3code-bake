import { useGT } from "gt-react";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";

export function ConnectionTraceId({
  traceId,
  tone = "muted",
  activation = "press",
}: {
  readonly traceId: string;
  readonly tone?: "muted" | "danger";
  readonly activation?: "press" | "longPress";
}) {
  const gt = useGT();
  const copy = () => copyTextWithHaptic(traceId, { target: "connection-trace-id" });
  return (
    <>
      {" "}
      {gt`Trace ID:`}{" "}
      <Text
        accessibilityHint={
          activation === "longPress" ? gt`Long press to copy the trace ID` : gt`Copies the trace ID`
        }
        accessibilityLabel={gt`Copy trace ID ${{ traceId }}`}
        accessibilityRole="button"
        accessibilityActions={[{ name: "activate", label: gt`Copy trace ID` }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "activate") copy();
        }}
        className={cn(
          "underline",
          tone === "danger" ? "text-danger-foreground" : "text-foreground-muted",
        )}
        onLongPress={
          activation === "longPress"
            ? () => {
                copy();
              }
            : undefined
        }
        // Engine gap (#1170): a press cannot be stopped, so what stands around this text is pressed too.
        onPress={() => {
          if (activation === "press") copy();
        }}
      >
        {traceId}
      </Text>
    </>
  );
}
