import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vite-plus/test";

import tints from "../../generated-tint-colors.json";
import defaults from "../../generated-uniwind-default-theme-variables.json";
import { resolveClassNames } from "./uniwind-resolve";

const source = path.resolve(import.meta.dirname, "..");
const used = new Set<string>();
for (const file of fs.readdirSync(source, { recursive: true, encoding: "utf8" })) {
  if (!/\.tsx?$/.test(file) || file.startsWith("platform") || file.includes(".test.")) continue;
  const text = fs.readFileSync(path.join(source, file), "utf8");
  for (const [name] of text.matchAll(/(?<![\w-])accent-[a-z][a-z\d-]*(?:\/\d+)?/g)) used.add(name);
}

it.each(["light", "dark"] as const)("knows every tint that the app names, in %s", (appearance) => {
  const variables = { ...tints[appearance], ...defaults[appearance] };
  expect(used.size).toBeGreaterThan(30);
  expect([...used].filter((name) => !resolveClassNames(name, variables).accentColor)).toEqual([]);
});

it("writes the colors of the palette as sRGB", () => {
  expect(tints.light["--color-red-500"]).toBe("#fb2c36");
  expect(tints.light["--color-white"]).toBe("#fff");
  expect(resolveClassNames("accent-white/70", tints.dark)).toEqual({
    accentColor: "rgba(255, 255, 255, 0.7)",
  });
});
