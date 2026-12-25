import type { PageFrameProps } from "./PageFrame.types";

/** Screens draw their own bar in this look. */
export function PageFrame(props: PageFrameProps) {
  return props.children;
}
