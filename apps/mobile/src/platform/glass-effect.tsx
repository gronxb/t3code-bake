import { View, type ViewProps } from "@bake-native/react";

// Engine gap: no primitive draws Apple's glass. The app then takes the solid surfaces it already
// has for iOS versions without glass, and for Android.
export const isGlassEffectAPIAvailable = (): boolean => false;

export interface GlassViewProps extends ViewProps {
  readonly glassEffectStyle?: unknown;
  readonly tintColor?: string;
  readonly isInteractive?: boolean;
  readonly colorScheme?: "auto" | "light" | "dark";
}

export function GlassView({
  glassEffectStyle: _style,
  tintColor: _tintColor,
  isInteractive: _isInteractive,
  colorScheme: _colorScheme,
  ...props
}: GlassViewProps) {
  return <View {...props} />;
}

export function GlassContainer({
  spacing: _spacing,
  ...props
}: ViewProps & { readonly spacing?: number }) {
  return <View {...props} />;
}
