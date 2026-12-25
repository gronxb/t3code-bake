import { Text } from "./views";

/** Stand-in until the branch port/markdown is merged: shows the text as it was written. */
export function EnrichedMarkdownText(props: Record<string, any>) {
  return (
    <Text className="font-sans text-base text-foreground" selectable>
      {String(props.markdown ?? "")}
    </Text>
  );
}
