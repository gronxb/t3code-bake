import type { PointerEvent } from "react";

const LONG_PRESS_MS = 500;
const DRAG_DISTANCE = 8;

/**
 * What the pointer did before a press. The press event alone does not tell, so the pressed view
 * gives its pointer events here. A press without a pointer, as from a screen reader, is a plain one.
 */
export class PressTrack {
  private down: { readonly x: number; readonly time: number } | null = null;
  private result = { held: false, dragged: false };

  onPointerDown = (event: Pick<PointerEvent, "clientX" | "timeStamp">): void => {
    this.down = { x: event.clientX, time: event.timeStamp };
    this.result = { held: false, dragged: false };
  };

  onPointerUp = (event: Pick<PointerEvent, "clientX" | "timeStamp">): void => {
    if (!this.down) return;
    this.result = {
      // Long presses are timed in JS. While JS is behind, the release is handled before the timer,
      // but the host's own times do not lag.
      held: event.timeStamp - this.down.time >= LONG_PRESS_MS,
      dragged: Math.abs(event.clientX - this.down.x) > DRAG_DISTANCE,
    };
    this.down = null;
  };

  /** The answer for the press that is handled now. The next press starts anew. */
  take(): { readonly held: boolean; readonly dragged: boolean } {
    const { result } = this;
    this.result = { held: false, dragged: false };
    return result;
  }
}
