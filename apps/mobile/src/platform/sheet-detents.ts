/** The heights a sheet may have, from its parts of the window's height. */
export const sheetHeights = (
  detents: ReadonlyArray<number> | "fitToContents",
  windowHeight: number,
): ReadonlyArray<number> =>
  (detents === "fitToContents" ? [0.9] : detents).map((part) => Math.round(part * windowHeight));

/** Where a sheet rests after a drag: the next height in a fast drag's direction, or the nearest. */
export function sheetHeightAfterDrag(
  heights: ReadonlyArray<number>,
  from: number,
  movedDown: number,
  velocityDown: number,
): number | "close" {
  const height = heights[from]! - movedDown;
  if (velocityDown > 500) {
    const lower = heights.findLastIndex((candidate) => candidate < height);
    return lower === -1 ? "close" : lower;
  }
  if (velocityDown < -500) {
    const higher = heights.findIndex((candidate) => candidate > height);
    return higher === -1 ? heights.length - 1 : higher;
  }
  if (height < heights[0]! / 2) return "close";
  let nearest = 0;
  for (const [index, candidate] of heights.entries())
    if (Math.abs(candidate - height) < Math.abs(heights[nearest]! - height)) nearest = index;
  return nearest;
}
