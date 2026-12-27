import { createContext } from "react";

const CLICK_COMES_WITHIN_MS = 100;

/**
 * Whether a drag has taken the pointer that also pressed something under it. Upstream's gesture
 * library cancels such a press when the drag starts: a swiped row neither opens nor shows its menu.
 */
export class PressClaim {
  private held = false;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly outer: PressClaim | null = null) {}

  get taken(): boolean {
    return this.held || (this.outer?.taken ?? false);
  }
  take(): void {
    clearTimeout(this.timer);
    this.held = true;
  }
  /** At the next pointer. */
  drop(): void {
    clearTimeout(this.timer);
    this.held = false;
  }
  /** The click comes after the release. A later press may have no pointer: a screen reader's, a key's. */
  release(): void {
    if (this.held) this.timer = setTimeout(() => this.drop(), CLICK_COMES_WITHIN_MS);
  }
}

export const PressClaimContext = createContext<PressClaim | null>(null);
