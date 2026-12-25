import { BlurView } from "../../platform/blur";
import { Platform } from "../../platform/host-platform";
import { StyleSheet } from "../../platform/style";
import { View } from "../../platform/views";
import { type ColorValue } from "../../platform/react-native-gaps";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../../lib/mobileTheme";

export function GlassBackdrop(props: { readonly fallbackColor?: ColorValue }) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const supportsBlur = Platform.OS === "ios";
  const color = props.fallbackColor ?? themeVariables["--color-glass-fallback"];
  const colorStyle = {
    backgroundColor:
      supportsBlur || typeof color !== "string" ? color : themeColorWithAlpha(color, 1),
  };

  return (
    <>
      {supportsBlur ? (
        <BlurView
          pointerEvents="none"
          intensity={80}
          tint={themeAppearance === "dark" ? "dark" : "default"}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents="none"
        className="absolute inset-0 bg-glass-fallback"
        style={colorStyle}
      />
    </>
  );
}
