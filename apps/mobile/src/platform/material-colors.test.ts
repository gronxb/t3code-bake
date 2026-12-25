import { expect, it } from "vite-plus/test";

import { getMaterialColors, isDynamicColorAvailable } from "./material-colors";

it("gives the app's own colors, which the theme can add its alpha to", () => {
  expect(isDynamicColorAvailable).toBe(false);
  const light = getMaterialColors({ scheme: "light" });
  const dark = getMaterialColors({ scheme: "dark" });
  for (const color of [...Object.values(light), ...Object.values(dark)])
    expect(color).toMatch(/^#[\da-f]{6}(ff)?$/i);
  expect(light.surface).not.toBe(dark.surface);
});
