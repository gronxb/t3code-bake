import {
  accessibilityLabel,
  BottomSheet,
  Button,
  buttonBorderShape,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  frame,
  HStack,
  labelStyle,
  padding,
  Picker,
  pickerStyle,
  Spacer,
  tag,
  Text,
  tint,
  VStack,
} from "@bake-native/react/ui/swift-ui";
import { useGT } from "gt-react";
import { useState } from "react";

import { NativeThemeHost } from "./NativeThemeHost";
import { useControlTheme } from "./useControlTheme";
import type { NumberFieldProps } from "./NumberField.types";

export function NumberField(props: NumberFieldProps) {
  const gt = useGT();
  const { colors, fontSize } = useControlTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(props.value);
  const values = Array.from({ length: props.max - props.min + 1 }, (_, index) => props.min + index);
  if (!values.includes(draft)) values.push(draft);
  values.sort((a, b) => a - b);
  return (
    <NativeThemeHost matchContents>
      <Button
        onPress={() => {
          if (props.disabled) return;
          setDraft(props.value);
          setOpen(true);
        }}
        modifiers={[
          buttonStyle("bordered"),
          disabled(Boolean(props.disabled)),
          accessibilityLabel(`${props.label}: ${props.formatValue?.(props.value) ?? props.value}`),
          frame({ minWidth: 64, minHeight: 44 }),
          foregroundStyle(colors["--color-primary-text"]),
          font({ size: fontSize }),
        ]}
      >
        <Text>{String(props.value)}</Text>
      </Button>
      {/* Engine gap (#1170): no popover. A small sheet, as SwiftUI makes of one on a phone. */}
      <BottomSheet isPresented={open} onIsPresentedChange={setOpen} fitToContents>
        <VStack modifiers={[padding({ all: 12 })]}>
          <Picker
            label={props.label}
            selection={draft}
            onSelectionChange={setDraft}
            modifiers={[pickerStyle("wheel"), frame({ height: 180 })]}
          >
            {values.map((value) => (
              <Text
                key={value}
                modifiers={[tag(value), foregroundStyle(colors["--color-foreground"])]}
              >
                {props.formatValue?.(value) ?? String(value)}
              </Text>
            ))}
          </Picker>
          <HStack>
            <Button
              label={gt`Cancel`}
              systemImage="xmark"
              onPress={() => setOpen(false)}
              modifiers={[
                labelStyle("iconOnly"),
                buttonStyle("bordered"),
                buttonBorderShape("circle"),
                tint(colors["--color-foreground"]),
              ]}
            />
            <Spacer />
            <Button
              label={gt`Done`}
              systemImage="checkmark"
              onPress={() => {
                setOpen(false);
                if (!props.disabled && draft !== props.value) props.onValueChange(draft);
              }}
              modifiers={[
                labelStyle("iconOnly"),
                buttonStyle("borderedProminent"),
                buttonBorderShape("circle"),
                tint(colors["--color-prominent-action"]),
                foregroundStyle(colors["--color-prominent-action-foreground"]),
              ]}
            />
          </HStack>
        </VStack>
      </BottomSheet>
    </NativeThemeHost>
  );
}

export type { NumberFieldProps } from "./NumberField.types";
