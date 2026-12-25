import type { VerticalHinge } from "../lib/layout";

/** Engine gap: a folded device does not tell its hinge here, so every window counts as flat. */
export function AndroidHingeObserver(_props: {
  readonly onChange: (hinge: VerticalHinge | null, windowHinge: VerticalHinge | null) => void;
}) {
  return null;
}
