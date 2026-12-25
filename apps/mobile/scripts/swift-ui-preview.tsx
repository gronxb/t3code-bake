/** Stands in for SwiftUI in a browser with `APP_LOOK=ios` (bake-plugins.ts): a symbol is a dot. */
import { View } from "@bake-native/react";
import type { ReactNode } from "react";

interface Modifier {
  readonly name: string;
  readonly value: unknown;
}
const modifier = (name: string) => (value?: unknown) => ({ name, value });
export const accessibilityLabel = modifier("accessibilityLabel");
export const buttonBorderShape = modifier("buttonBorderShape");
export const buttonStyle = modifier("buttonStyle");
export const disabled = modifier("disabled");
export const font = modifier("font");
export const foregroundStyle = modifier("foregroundStyle");
export const frame = modifier("frame");
export const glassEffect = modifier("glassEffect");
export const labelStyle = modifier("labelStyle");
export const labelsHidden = modifier("labelsHidden");
export const padding = modifier("padding");
export const pickerStyle = modifier("pickerStyle");
export const tag = modifier("tag");
export const tint = modifier("tint");

export function Image(props: {
  readonly systemName: string;
  readonly modifiers?: ReadonlyArray<Modifier>;
}) {
  const of = (name: string) => props.modifiers?.find((entry) => entry.name === name)?.value;
  const size = ((of("font") as { size?: number } | undefined)?.size ?? 20) * 0.7;
  const color = (of("foregroundStyle") as string | undefined) ?? "gray";
  return (
    <View
      style={{
        width: size,
        height: size,
        borderWidth: 2,
        borderStyle: "solid",
        borderColor: color,
        borderRadius: size / 4,
      }}
    />
  );
}

const Children = (props: { readonly children?: ReactNode }) => <>{props.children}</>;
const Nothing = () => null;
export const Host = Children;
/** With glass, a gray box: enough to see where it lies. */
export function HStack(props: {
  readonly modifiers?: ReadonlyArray<Modifier>;
  readonly children?: ReactNode;
}) {
  const glass = props.modifiers?.find((entry) => entry.name === "glassEffect")?.value as
    | { readonly shape?: "capsule" | { readonly roundedRectangle: number } }
    | undefined;
  if (glass === undefined) return <>{props.children}</>;
  const shape = glass.shape;
  const borderRadius = typeof shape === "object" ? shape.roundedRectangle : 999;
  return (
    <View
      style={{
        position: "absolute",
        inset: 0,
        borderRadius,
        backgroundColor: "rgba(128, 128, 128, 0.2)",
        pointerEvents: "none",
      }}
    />
  );
}
export const VStack = Children;
export const Text = Nothing;
export const Button = Nothing;
export const BottomSheet = Nothing;
export const Picker = Nothing;
export const ProgressView = Nothing;
export const Slider = Nothing;
export const Spacer = Nothing;
