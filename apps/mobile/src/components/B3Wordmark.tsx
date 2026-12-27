import { APP_NAME } from "../lib/mobileBranding";
import type { ColorValue } from "../platform/react-native-gaps";
import { useResolveClassNames } from "../platform/uniwind";

/** The original's wordmark with a B in place of its T: same size, weight and place. */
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
        fillRule="evenodd"
        d="M16.5 37H42.2C52.6 37 58.9 42.4 58.9 51C58.9 56.7 56.1 61.1 51.2 63.4C57.8 65.3 61.7 70.3 61.7 77.1C61.7 87.1 54.8 93 43.6 93H16.5ZM29.46 47.2V59.4H40.6C44 59.4 45.9 57.2 45.9 53.3C45.9 49.4 44 47.2 40.6 47.2ZM29.46 69.4V82.8H41.8C46 82.8 48.4 80.4 48.4 76.1C48.4 71.8 46 69.4 41.8 69.4ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L91.99 47.4H68.1653V37H107.365V45.4L94.78 59.73C98.8 60.3 102.1 61.75 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z"
        fill={String(props.color ?? themed ?? "currentColor")}
      />
    </svg>
  );
}
