// What Material 3's loading indicator shows at a time (LoadingIndicator.kt, 1.5.0-beta01): seven
// shapes that turn into each other with a bouncy spring, each time with a quarter turn.
import shapes from "./loading-shapes.json";
import { springTiming } from "./motion-values";

export const LOADING_SIZE = 48;
/** The shape is 38 of the 48 points, less what the widest shape needs to turn without being cut. */
const DRAWN = LOADING_SIZE * (38 / 48) * shapes.scale;
/** A new morph starts every 650 ms. */
const INTERVAL = 650;
const STIFFNESS = 200;
const DAMPING = 0.6;
/** Compose ends the spring when its swing is below a tenth of the way, and jumps to the end. */
const MORPH = Math.trunc(
  (Math.log(Math.hypot(10, (10 * DAMPING) / Math.sqrt(1 - DAMPING ** 2))) /
    (DAMPING * Math.sqrt(STIFFNESS))) *
    1000,
);
const spring = springTiming(STIFFNESS, DAMPING);

export interface LoadingFrame {
  readonly morph: number;
  readonly progress: number;
  /** Degrees, clockwise. */
  readonly turn: number;
  /** Milliseconds until the shape moves again; 0 while it moves. */
  readonly rest: number;
}

export function loadingFrame(elapsed: number): LoadingFrame {
  const cycle = Math.floor(elapsed / INTERVAL);
  const time = elapsed - cycle * INTERVAL;
  const moves = time < MORPH;
  const progress = moves ? spring.easing(time / spring.duration) : 0;
  const morph = moves ? cycle : cycle + 1;
  return {
    morph: morph % shapes.morphs.length,
    progress,
    turn: ((morph + 1 + progress) * 90) % 360,
    rest: moves ? 0 : INTERVAL - time,
  };
}

/** The outline in a box of LOADING_SIZE, turned, with the middle of its points in the middle. */
export function loadingPath({ morph, progress, turn }: LoadingFrame): string {
  const { from, to } = shapes.morphs[morph]!;
  const points = from.map((start, index) => start + (to[index]! - start) * progress);
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index < points.length; index += 2) {
    left = Math.min(left, points[index]!);
    right = Math.max(right, points[index]!);
    top = Math.min(top, points[index + 1]!);
    bottom = Math.max(bottom, points[index + 1]!);
  }
  const angle = (turn * Math.PI) / 180;
  const cos = Math.cos(angle) * DRAWN;
  const sin = Math.sin(angle) * DRAWN;
  let path = "";
  for (let index = 0; index < points.length; index += 2) {
    const x = points[index]! - (left + right) / 2;
    const y = points[index + 1]! - (top + bottom) / 2;
    path += index === 0 ? "M" : index % 6 === 2 ? "C" : " ";
    path += `${(LOADING_SIZE / 2 + x * cos - y * sin).toFixed(2)} ${(LOADING_SIZE / 2 + x * sin + y * cos).toFixed(2)}`;
  }
  return `${path}Z`;
}
