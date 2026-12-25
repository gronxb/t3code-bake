import { StyleSheet } from "@bake-native/react";
import { frame, glassEffect, Host, HStack, Spacer } from "@bake-native/react/ui/swift-ui";

import type { GlassContainerProps, GlassViewProps } from "./glass-effect.types";
import { Platform } from "./host-platform";
import { View } from "./views";

/** The preview of this look in a browser shows the newest system. */
const available = Number.parseInt(String(Platform.Version), 10) >= 26;

export const isGlassEffectAPIAvailable = (): boolean => available;

const FILL = { position: "absolute", inset: 0, pointerEvents: "none" } as const;

/**
 * A box on Apple's glass. The glass lies behind the content and takes no touches. It is a capsule,
 * as in SwiftUI, unless `style` has a `borderRadius`; it does not see a `rounded-…` class.
 */
export function GlassView({
  glassEffectStyle = "regular",
  tintColor,
  isInteractive = false,
  colorScheme = "auto",
  children,
  ...props
}: GlassViewProps) {
  const variant = typeof glassEffectStyle === "string" ? glassEffectStyle : glassEffectStyle.style;
  const radius = Number(StyleSheet.flatten(props.style)?.borderRadius ?? 999);
  return (
    <View {...props}>
      {variant === "none" ? null : (
        <Host style={FILL} colorScheme={colorScheme === "auto" ? undefined : colorScheme}>
          <HStack
            modifiers={[
              frame({ maxWidth: "infinity", maxHeight: "infinity" }),
              glassEffect({
                glass: { variant, interactive: isInteractive, tint: tintColor },
                shape: radius >= 999 ? "capsule" : { roundedRectangle: radius },
              }),
            ]}
          >
            <Spacer />
          </HStack>
        </Host>
      )}
      {children}
    </View>
  );
}

// Engine gap (#1170): `GlassEffectContainer` merges only what SwiftUI draws, so two glass boxes
// that come close do not flow into each other.
export function GlassContainer({ spacing: _spacing, ...props }: GlassContainerProps) {
  return <View {...props} />;
}
