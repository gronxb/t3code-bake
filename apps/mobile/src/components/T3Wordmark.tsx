import type { ColorValue } from "../platform/react-native-gaps";
import Svg, { Path } from "../platform/svg";
import { withUniwind } from "../platform/uniwind";
import { APP_NAME } from "../lib/mobileBranding";

const ThemedPath = withUniwind(Path);

/** The mark of Thread Desk (scripts/generate-brand-art.mts) under upstream's name and in its size. */
export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 94 / 57;
  return (
    <Svg
      accessibilityLabel={APP_NAME}
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="0 0 94 57"
    >
      <ThemedPath
        d="M5 51.5H39C62 51.5 70 35 66 20C62.5 5 31.5 5 28 20C24 35 32 51.5 55 51.5H89"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="none"
        stroke="currentColor"
        strokeWidth={9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
