import { useState } from "react";
import { TextInput, View } from "../../platform/views";

import { cn } from "../../lib/cn";
import { flattenThemeColor } from "../../lib/mobileTheme";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { SecretRevealButton } from "./SecretRevealButton";
import type { SecretTextInputProps } from "./SecretTextInput.types";

const FONT_SIZE = 16;
const LINE_HEIGHT = 24;

/** A field for a secret, or for a value a password manager must not offer to fill. */
export function SecretTextInput({
  onMount,
  secret = true,
  plain = false,
  ...props
}: SecretTextInputProps) {
  const theme = useUniwindTheme();
  const surface = theme[plain ? "--color-grouped-card" : "--color-input"];
  const [revealed, setRevealed] = useState(false);
  return (
    <View
      className={cn(
        "flex-row items-center gap-1",
        plain ? "flex-1" : "min-h-13.5 rounded-2xl border border-input-border bg-input pl-3.5",
        !plain && (secret ? "pr-1.5" : "pr-3.5"),
      )}
    >
      <TextInput
        ref={
          onMount === undefined
            ? undefined
            : (input) => onMount(input === null ? null : { focus: () => input.focus() })
        }
        accessibilityLabel={props.accessibilityLabel}
        value={props.value}
        placeholder={props.placeholder}
        placeholderTextColor={flattenThemeColor(theme["--color-placeholder"], surface)}
        editable={props.editable}
        secureTextEntry={secret && !revealed}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType={props.returnKeyType ?? "done"}
        onChangeText={props.onChangeText}
        onSubmitEditing={(event) => props.onSubmitEditing(event.nativeEvent.text)}
        className="font-sans"
        style={{
          flex: 1,
          minWidth: 0,
          height: LINE_HEIGHT,
          padding: 0,
          fontSize: FONT_SIZE,
          lineHeight: LINE_HEIGHT,
          color: flattenThemeColor(theme["--color-foreground"], surface),
        }}
      />
      {secret ? (
        <SecretRevealButton revealed={revealed} onPress={() => setRevealed(!revealed)} />
      ) : null}
    </View>
  );
}
