import { accessibilityLabel, disabled, Slider, tint } from "@bake-native/react/ui/swift-ui";
import * as Haptics from "../../platform/haptics";
import { View } from "../../platform/views";

import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { NativeThemeHost } from "./NativeThemeHost";
import type { SliderRowProps } from "./SliderRow.types";
import { useControlTheme } from "./useControlTheme";

export type { SliderRowProps } from "./SliderRow.types";

export function SliderRow(props: SliderRowProps) {
  const { colors } = useControlTheme();
  const commit = (value: number) => {
    if (props.disabled) return;
    const next = Math.min(
      props.max,
      Math.max(props.min, props.min + Math.round((value - props.min) / props.step) * props.step),
    );
    if (next === props.value) return;
    void Haptics.selectionAsync().catch(() => undefined);
    props.onChange(next);
  };
  return (
    <View className={props.disabled ? "gap-1 p-4 opacity-[0.45]" : "gap-1 p-4"}>
      <View className="flex-row items-center gap-4">
        <SymbolView name={props.icon} size={22} tintColorClassName="accent-icon" />
        <AppText className="flex-1 text-lg text-foreground">{props.label}</AppText>
        <AppText className="text-base font-t3-medium text-foreground-muted">
          {props.valueLabel}
        </AppText>
      </View>
      <View className="flex-row items-center gap-3">
        {props.minimumIcon ? (
          <SymbolView name={props.minimumIcon} size={15} tintColorClassName="accent-icon-muted" />
        ) : null}
        <NativeThemeHost style={{ flex: 1, height: 44 }}>
          <Slider
            min={props.min}
            max={props.max}
            step={props.step}
            value={props.value}
            modifiers={[
              tint(colors["--color-primary"]),
              disabled(Boolean(props.disabled)),
              // Engine gap (#1170): the slider reads its number, not `valueLabel`.
              accessibilityLabel(props.label),
            ]}
            // Engine gap (#1170): the end of a drag is not told, so each step counts.
            onValueChange={commit}
          />
        </NativeThemeHost>
        {props.maximumIcon ? (
          <SymbolView name={props.maximumIcon} size={22} tintColorClassName="accent-icon-muted" />
        ) : null}
      </View>
    </View>
  );
}
