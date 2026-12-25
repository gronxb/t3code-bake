// The editor of the message field, over a plain text input. Upstream's own native editor also
// draws chips for skills, files and models inside the text; an input holds plain text only, so
// here they show as the text they stand for (an engine gap).
import { useEffect, useImperativeHandle, useRef } from "react";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../features/settings/appearance/useScaledTextRole";
import { DEFAULT_COMPOSER_ENTER_BEHAVIOR } from "../lib/composerEnterBehavior";
import { isDesktop } from "../platform/host-platform";
import { Text, TextInput, View, type TextInputRef } from "../platform/views";
import type { ComposerEditorProps } from "./T3ComposerEditor.types";

export function ComposerEditor(props: ComposerEditorProps) {
  const {
    contentInsetVertical = 0,
    enterBehavior = DEFAULT_COMPOSER_ENTER_BEHAVIOR,
    onContentSizeChange,
    onSelectionChange,
    onSubmit,
    autoCorrect,
    autoFocus,
    editable,
    multiline = true,
    onBlur,
    onChangeText,
    onFocus,
    placeholder,
    placeholderHint,
    readOnly,
    ref,
    selection,
    style,
    textStyle,
    value,
  } = props;
  const input = useRef<TextInputRef>(null);
  const bodyText = useScaledTextRole("body");
  const fontFamily = useAppearancePreferences().fontFamilies.regular;

  useImperativeHandle(
    ref,
    () => ({
      focus: () => input.current?.focus(),
      blur: () => input.current?.blur(),
      setSelection: ({ start, end }) => input.current?.setSelection(start, end),
      flushPendingInput: async () => true,
    }),
    [],
  );
  // Where the host does not tell the selection, the end of the text stands for it, so a menu for
  // "@" and "/" opens while typing.
  const tellsSelection = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stands in for a selection event
  useEffect(() => {
    if (tellsSelection.current) return;
    onSelectionChange?.({ start: value.length, end: value.length });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- only when the text changes
  }, [value]);

  const shown = [placeholder, placeholderHint].filter(Boolean).join(" ");
  const written = value || shown;
  return (
    <View style={[{ minHeight: 0 }, style]}>
      {/* Engine gap (#1170): an input does not tell the size of its text. The same text, unseen, does. */}
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="pointer-events-none absolute top-0 left-0 max-w-full opacity-0"
        onLayout={({ nativeEvent: { layout } }) =>
          onContentSizeChange?.({ width: layout.width, height: layout.height })
        }
      >
        <Text style={[{ fontFamily, ...bodyText }, textStyle]}>
          {written.endsWith("\n") ? `${written}\u200b` : written}
        </Text>
      </View>
      <TextInput
        ref={input}
        multiline={multiline}
        value={value}
        placeholder={shown}
        placeholderTextColorClassName="accent-placeholder"
        autoFocus={autoFocus}
        autoCorrect={autoCorrect}
        editable={editable}
        readOnly={readOnly}
        selection={selection}
        onChangeText={onChangeText}
        onSelectionChange={({ nativeEvent }) => {
          tellsSelection.current = true;
          onSelectionChange?.(nativeEvent.selection);
        }}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.isComposing || !onSubmit || !isDesktop) return;
          const command = event.ctrlKey === true || event.metaKey === true;
          // A command chord sends the other way; without one, "newline" keeps Enter for the text.
          if (event.shiftKey || (enterBehavior === "newline" && !command)) return;
          event.preventDefault?.();
          onSubmit(command && enterBehavior === "send");
        }}
        className="border-0 bg-transparent p-0 text-foreground"
        style={[
          {
            flexGrow: 1,
            minHeight: 0,
            fontFamily,
            ...bodyText,
            paddingVertical: contentInsetVertical,
          },
          textStyle,
        ]}
      />
    </View>
  );
}

export type {
  ComposerEditorHandle,
  ComposerEditorProps,
  ComposerEditorSelection,
  ComposerTextPaste,
} from "./T3ComposerEditor.types";
