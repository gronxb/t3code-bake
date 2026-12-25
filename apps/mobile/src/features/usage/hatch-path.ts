/** How far apart the lines are, along both edges. */
const STEP = 6;

/** Rising diagonal lines that fill the box from `left` to `right`, as the `d` of one path. */
export function hatchPath(left: number, right: number, height: number): string {
  const lines: string[] = [];
  // Along each line x + y stays the same, so the hatching of neighbours lines up.
  for (let sum = Math.ceil(left / STEP) * STEP; sum < right + height; sum += STEP) {
    const from = Math.max(left, sum - height);
    const to = Math.min(right, sum);
    if (to > from) lines.push(`M${from} ${sum - from}L${to} ${sum - to}`);
  }
  return lines.join("");
}
