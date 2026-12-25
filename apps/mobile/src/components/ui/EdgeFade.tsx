import { useId } from "react";

const LINES = {
  left: { x1: "100%", x2: "0%", y1: "0%", y2: "0%" },
  right: { x1: "0%", x2: "100%", y1: "0%", y2: "0%" },
  top: { x1: "0%", x2: "0%", y1: "100%", y2: "0%" },
  bottom: { x1: "0%", x2: "0%", y1: "0%", y2: "100%" },
} as const;

/** Fills its parent with `color`, from nothing up to the full color at the side `to`. */
export function EdgeFade(props: { readonly to: keyof typeof LINES; readonly color: string }) {
  const line = LINES[props.to];
  const id = `fade-${useId().replace(/[^\w-]/gu, "")}`;
  return (
    <svg width="100%" height="100%" aria-hidden>
      <defs>
        <linearGradient id={id} x1={line.x1} x2={line.x2} y1={line.y1} y2={line.y2}>
          <stop offset={0} stopColor={props.color} stopOpacity={0} />
          <stop offset={1} stopColor={props.color} stopOpacity={1} />
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
