import { describe, expect, it } from "vite-plus/test";

import { deriveDropdownLeft, deriveMenuVerticalPlacement } from "./menu-placement";

const base = { gap: 6, margin: 12, minHeight: 110 };

describe("deriveMenuVerticalPlacement", () => {
  it.each([
    {
      name: "room below opens down",
      input: { anchorY: 100, anchorHeight: 40, overlayHeight: 800, keyboardInset: 300 },
      expected: { maxHeight: 342, top: 146 },
    },
    {
      name: "room above opens up",
      input: { anchorY: 400, anchorHeight: 40, overlayHeight: 800, keyboardInset: 300 },
      expected: { maxHeight: 382, bottom: 406 },
    },
  ])("$name", ({ input, expected }) => {
    expect(deriveMenuVerticalPlacement({ ...base, ...input })).toEqual(expected);
  });
});

describe("deriveDropdownLeft", () => {
  it.each([
    { name: "a wide trigger past the middle", anchorX: 476, anchorWidth: 480, expected: 476 },
    { name: "a trigger near the end", anchorX: 1040, anchorWidth: 48, expected: 888 },
    { name: "a trigger cut off at the start", anchorX: -20, anchorWidth: 48, expected: 0 },
    { name: "a trigger cut off at the end", anchorX: 1080, anchorWidth: 48, expected: 900 },
  ])("$name", ({ anchorX, anchorWidth, expected }) => {
    expect(deriveDropdownLeft({ anchorX, anchorWidth, menuWidth: 200, windowWidth: 1100 })).toBe(
      expected,
    );
  });
});
