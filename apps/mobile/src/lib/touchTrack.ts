/** Longer than the way from the last lifted finger to its press, shorter than a person's next one. */
const PRESS_AFTER_LIFT_MS = 300;

/**
 * Tells a press that ends a gesture from a plain one. The press event does not name its pointer,
 * and a press from a screen reader has none, so an earlier gesture must not swallow it.
 */
export class TouchTrack {
  private readonly fingers = new Set<number>();
  private gestured = false;
  private liftedAt = -Infinity;

  down(id: number): void {
    if (this.fingers.size === 0) this.gestured = false;
    this.fingers.add(id);
    if (this.fingers.size > 1) this.gestured = true;
  }

  up(id: number, now: number): void {
    this.fingers.delete(id);
    this.liftedAt = now;
  }

  markGesture(): void {
    this.gestured = true;
  }

  get count(): number {
    return this.fingers.size;
  }

  /** Whether the press that is handled now comes from a finger. */
  isTouch(now: number): boolean {
    return this.fingers.size > 0 || now - this.liftedAt < PRESS_AFTER_LIFT_MS;
  }

  endsGesture(now: number): boolean {
    return this.gestured && this.isTouch(now);
  }
}
