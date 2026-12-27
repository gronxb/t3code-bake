import { APP_NAME } from "../lib/mobileBranding";
import type { ColorValue } from "../platform/react-native-gaps";
import { useResolveClassNames } from "../platform/uniwind";

/** This app's own mark. It fills the box of the original's wordmark, so the title keeps its size. */
export function B3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const themed = useResolveClassNames(props.colorClassName).accentColor;
  const aspectRatio = 94.3941 / 56.96;
  return (
    <svg
      aria-label={APP_NAME}
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="15.5309 37 94.3941 56.96"
    >
      <path
        d="M24 43H42.5A10.25 10.25 0 0 1 42.5 63.5H24M42.5 63.5A11.75 11.75 0 0 1 42.5 87H24V43M72 43H91.8A10.25 10.25 0 0 1 91.8 63.5H79M91.8 63.5A11.75 11.75 0 0 1 91.8 87H72"
        fill="none"
        stroke={String(props.color ?? themed ?? "currentColor")}
        strokeWidth="12"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
