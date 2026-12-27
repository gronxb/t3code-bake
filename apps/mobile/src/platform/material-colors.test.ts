import { beforeEach, expect, it, vi } from "vite-plus/test";

const colors = vi.hoisted(() => ({ known: new Map<string, number>() }));
vi.mock("@bake-native/core", async (original) => ({
  ...(await original<typeof import("@bake-native/core")>()),
  NativeModuleRegistry: {
    get: () => ({
      read: (names: string[]) =>
        names.every((name) => colors.known.has(name))
          ? names.map((name) => colors.known.get(name)!)
          : null,
    }),
  },
}));

beforeEach(() => {
  vi.resetModules();
  colors.known.clear();
});
const load = () => import("./material-colors");
const tones = () => {
  for (const [at, family] of ["accent1", "accent2", "accent3", "neutral2"].entries())
    for (const [index, step] of [0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900].entries())
      colors.known.set(`${family}_${step}`, 0x101010 * at + index);
};

it("has no such colors where the system tells none", async () => {
  expect((await load()).isDynamicColorAvailable).toBe(false);
});

it("makes the roles from the tones of Android 12 and 13", async () => {
  tones();
  const { getMaterialColors, isDynamicColorAvailable } = await load();
  expect(isDynamicColorAvailable).toBe(true);
  const light = getMaterialColors({ scheme: "light" });
  const dark = getMaterialColors({ scheme: "dark" });
  expect([light.primary, dark.primary]).toEqual(["#000008", "#000004"]);
  expect([light.inversePrimary, dark.inversePrimary]).toEqual(["#000004", "#000008"]);
  expect([light.outline, dark.outline]).toEqual(["#303037", "#303036"]);
  // Tones the system does not have, made from tone 40: nearly white and nearly black.
  expect(parseInt(light.surface.slice(1, 3), 16)).toBeGreaterThan(0xf0);
  expect(parseInt(dark.surface.slice(1, 3), 16)).toBeLessThan(0x20);
  for (const color of [...Object.values(light), ...Object.values(dark)])
    expect(color).toMatch(/^#[\dA-F]{6}$/);
});

it("takes the system's own roles from Android 14 on", async () => {
  tones();
  const before = (await load()).getMaterialColors({ scheme: "light" });
  for (const role of Object.keys(before))
    for (const scheme of ["light", "dark"])
      colors.known.set(
        `${role.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}_${scheme}`,
        scheme === "light" ? 0xabcdef : 0x123456,
      );
  const { getMaterialColors } = await load();
  expect(getMaterialColors({ scheme: "light" }).surfaceContainerHighest).toBe("#ABCDEF");
  expect(getMaterialColors({ scheme: "dark" }).onSecondaryContainer).toBe("#123456");
  expect(getMaterialColors({ scheme: "dark" }).errorContainer).toBe("#8C1D18");
});
