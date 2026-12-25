// Writes generated-tint-colors.json: the colors that only the CSS knows, as values for icon tints
// and other props that take no class. Hex, because not every such prop reads oklch().
//   node scripts/generate-tint-colors.mts
import * as fs from "node:fs";
import * as path from "node:path";

const app = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(app, file), "utf8");
const colors = (css: string) =>
  [...css.matchAll(/(--color-[\w-]+): ([^;]+);/g)].map(
    ([, name, value]) => [name!, value!] as const,
  );

const byte = (channel: number) =>
  Math.round(Math.min(1, Math.max(0, channel)) * 255)
    .toString(16)
    .padStart(2, "0");

/** CSS Color 4: oklch() to sRGB; a color outside sRGB is clipped. */
function toHex(color: string): string {
  const match = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+|none)(?: \/ ([\d.]+)%)?\)$/.exec(color);
  if (!match) return color;
  const [lightness, chroma, hue, percent] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const angle = ((hue || 0) * Math.PI) / 180; // A gray has the hue `none`.
  const a = chroma * Math.cos(angle);
  const b = chroma * Math.sin(angle);
  const l = (lightness / 100 + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness / 100 - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness / 100 - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const rgb = linear.map((channel) =>
    byte(channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055),
  );
  return `#${rgb.join("")}${match[4] === undefined ? "" : byte(percent / 100)}`;
}

const palette = colors(read("node_modules/tailwindcss/theme.css")).filter(([name]) =>
  /^--color-(?:black|white|[a-z]+-500)$/.test(name),
);
const themes = read("generated-uniwind-themes.css");
const theme = (name: string) =>
  colors(themes.split(`@variant ${name} {`)[1]!.split("}")[0]!).filter(([variable]) =>
    /^--color-(?:adaptive|clerk)-/.test(variable),
  );

fs.writeFileSync(
  path.join(app, "generated-tint-colors.json"),
  `${JSON.stringify(
    Object.fromEntries(
      ["light", "dark"].map((name) => [
        name,
        Object.fromEntries([...palette, ...theme(name)].map(([key, value]) => [key, toHex(value)])),
      ]),
    ),
    null,
    2,
  )}\n`,
);
