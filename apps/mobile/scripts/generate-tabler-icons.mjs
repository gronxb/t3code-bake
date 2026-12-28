// Writes src/platform/tabler-icons.generated.ts: the shapes of the Tabler icons the app names.
//   node scripts/generate-tabler-icons.mjs <folder of an unpacked @tabler/icons package>
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const app = NodePath.resolve(import.meta.dirname, "..");
const from = NodePath.resolve(process.argv[2]);
const read = (kind) =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(from, `tabler-nodes-${kind}.json`), "utf8"));
const outline = read("outline");
const filled = read("filled");
const kebab = (name) =>
  name
    .replace(/([a-z])([A-Z0-9])/g, "$1-$2")
    .replace(/([A-Z0-9])([A-Z][a-z])/g, "$1-$2")
    .replace(/([0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();

const names = new Set();
for (const entry of NodeFS.readdirSync(NodePath.join(app, "src"), {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue;
  const text = NodeFS.readFileSync(NodePath.join(entry.parentPath, entry.name), "utf8");
  for (const [, names_] of text.matchAll(/import \{([^}]*)\} from "[^"]*tabler-icons\.generated"/g))
    for (const name of names_.split(",")) if (/^\s*Icon\w/.test(name)) names.add(name.trim());
}
const lines = [...names].sort().map((name) => {
  const isFilled = name.endsWith("Filled");
  const key = kebab(name.slice(4, isFilled ? -6 : undefined));
  const nodes = (isFilled ? filled : outline)[key];
  if (!nodes) throw new Error(`${name}: no "${key}" in @tabler/icons`);
  const paths = nodes.map(([tag, attributes]) => {
    if (tag !== "path") throw new Error(`${name}: <${tag}>`);
    return JSON.stringify(attributes.d);
  });
  return `export const ${name} = /* @__PURE__ */ createIcon("${isFilled ? "filled" : "outline"}", [${paths.join(", ")}]);`;
});
NodeFS.writeFileSync(
  NodePath.join(app, "src/platform/tabler-icons.generated.ts"),
  `// Written by scripts/generate-tabler-icons.mjs from @tabler/icons 3.44.0.
// Tabler Icons: MIT License, Copyright (c) 2020-2026 Paweł Kuna.
import { createIcon } from "./icon";

${lines.join("\n")}
`,
);
console.log(`${lines.length} icons`);
