import { NativeThemeHost } from "./NativeThemeHost.android";
import { LoadingIndicator } from "../../platform/compose";
import { size as composeSize } from "../../platform/compose-modifiers";
import { StyleSheet } from "../../platform/style";
import { type ActivityIndicatorProps } from "@bake-native/react";
import { View } from "../../platform/views";
import { useResolveClassNames, withUniwind } from "../../platform/uniwind";

function AndroidActivityIndicator({
  animating = true,
  color,
  colorClassName: _colorClassName,
  className: _className,
  hidesWhenStopped: _hidesWhenStopped,
  size = "small",
  style,
  ...viewProps
}: ActivityIndicatorProps) {
  const { color: primaryColor } = useResolveClassNames("text-primary");
  const diameter = typeof size === "number" ? size : size === "large" ? 48 : 20;

  return (
    <View
      accessible={animating}
      accessibilityRole="progressbar"
      accessibilityState={{ busy: animating }}
      {...viewProps}
      style={[styles.container, style]}
    >
      <View
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        style={{ width: diameter, height: diameter }}
      >
        {animating ? (
          <NativeThemeHost ignoreSafeAreaKeyboardInsets style={{ flex: 1 }}>
            <LoadingIndicator
              color={color ?? primaryColor}
              modifiers={[composeSize(diameter, diameter)]}
            />
          </NativeThemeHost>
        ) : null}
      </View>
    </View>
  );
}

export const AppActivityIndicator = withUniwind(AndroidActivityIndicator);

const styles = StyleSheet.create({
  container: { alignItems: "center", justifyContent: "center" },
});
