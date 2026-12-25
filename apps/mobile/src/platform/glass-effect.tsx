import type { GlassContainerProps, GlassViewProps } from "./glass-effect.types";
import { View } from "./views";

/** Only iOS has glass. The app takes the solid surfaces it already has elsewhere. */
export const isGlassEffectAPIAvailable = (): boolean => false;

export function GlassView({
  glassEffectStyle: _style,
  tintColor: _tintColor,
  isInteractive: _isInteractive,
  colorScheme: _colorScheme,
  ...props
}: GlassViewProps) {
  return <View {...props} />;
}

export function GlassContainer({ spacing: _spacing, ...props }: GlassContainerProps) {
  return <View {...props} />;
}
