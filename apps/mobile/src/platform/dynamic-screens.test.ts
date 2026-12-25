import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";

/** A navigator reads its screens from its own children and refuses to draw anything else. */
const HIDDEN_SCREEN = /<Dynamic\s+as=\{\w+\.(?:Screen|Group)\}/;

it("finds a screen behind Dynamic", () => {
  expect("<Dynamic\n  as={Stack.Screen}\n  name").toMatch(HIDDEN_SCREEN);
  expect("<Dynamic as={Stack.Navigator}>").not.toMatch(HIDDEN_SCREEN);
});

it("hides no screen of a navigator behind Dynamic", () => {
  const source = join(import.meta.dirname, "..");
  const hidden = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .filter((file) => HIDDEN_SCREEN.test(readFileSync(join(source, file), "utf8")));
  expect(hidden).toEqual([]);
});
