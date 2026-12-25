import { View, type StyleProp, type ViewStyle } from "@bake-native/react";
import type { ReactNode } from "react";

export interface IconProps {
  readonly size?: number;
  readonly color?: string;
  readonly strokeWidth?: number;
  /** Fills the shapes of an outline icon, which are empty without it. */
  readonly fill?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly className?: string;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}
export type Icon = (props: IconProps) => ReactNode;

/** An icon on a 24 by 24 grid, drawn as lines or as filled shapes. */
export const createIcon = (kind: "outline" | "filled", paths: ReadonlyArray<string>): Icon =>
  function LineIcon({ size = 24, color = "#000000", strokeWidth = 2, fill = "none", ...props }) {
    return (
      <View
        className={props.className}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityRole={props.accessibilityLabel ? "image" : undefined}
        accessibilityElementsHidden={props.accessibilityLabel === undefined}
        testID={props.testID}
        style={[{ width: size, height: size, flexShrink: 0 }, props.style]}
      >
        <svg width={size} height={size} viewBox="0 0 24 24">
          {paths.map((d) =>
            kind === "filled" ? (
              <path key={d} d={d} fill={color} />
            ) : (
              <path
                key={d}
                d={d}
                fill={fill}
                stroke={color}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ),
          )}
        </svg>
      </View>
    );
  };
