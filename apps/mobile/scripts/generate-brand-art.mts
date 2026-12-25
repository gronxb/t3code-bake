/**
 * Draws all pictures of the Thread Desk brand: the icons, the splash and the layers of Welcome.
 *
 *   CHROME=<a Chrome or Chromium binary> node scripts/generate-brand-art.mts
 *
 * Everything here is drawn by this file. The mark is one thread that lies on a desk and makes a loop.
 * The layers keep the sizes and the geometry of `welcomeMotion.ts`, because it moves them.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { layers, motion } from "../../../packages/client-runtime/src/welcomeMotion.ts";

const assets = resolve(import.meta.dirname, "../assets");
const chrome = process.env.CHROME;
if (!chrome) throw new Error("CHROME is not set: the path of a Chrome or Chromium binary");

type Scheme = "dark" | "light";
const colors = {
  dark: {
    background: "#000000",
    face: ["#fffaf0", "#ffe3b8", "#fff4df"],
    side: ["#a8521c", "#f2994a", "#7a3512"],
    edge: "#ffe9c9",
    glow: ["#ffb35c", "#c2571f", "#4a1c10"],
    glowOpacity: 0.85,
    desk: ["#6b3015", "#2a1009", "#000000"],
    weave: ["#ffc27a", "#5fd0c0"],
    weaveOpacity: 0.55,
    threads: ["#ff9a5c", "#5fd0c0", "#ffd28f"],
    bead: "#fff4df",
  },
  light: {
    background: "#ffffff",
    face: ["#2b2420", "#0f0c0a", "#241d19"],
    side: ["#b9a897", "#8c7867", "#d8cabb"],
    edge: "#e08a45",
    glow: ["#ffe2c2", "#fff0df", "#fffaf4"],
    glowOpacity: 0.9,
    desk: ["#fdeedd", "#fff8f0", "#ffffff"],
    weave: ["#e08a45", "#3a9e90"],
    weaveOpacity: 0.32,
    threads: ["#e27a3a", "#3a9e90", "#d9a24e"],
    bead: "#c8601f",
  },
} as const;

/** The mark in a box of 94 x 57, also in `T3Wordmark.tsx`: the thread comes in on the desk, makes a loop and goes on. */
const MARK = "M5 51.5H39C62 51.5 70 35 66 20C62.5 5 31.5 5 28 20C24 35 32 51.5 55 51.5H89";
const MARK_WIDTH = 9;

const svg = (width: number, height: number, box: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box}">${body}</svg>`;
const thread = (stroke: string, more = "") =>
  `<path d="${MARK}" fill="none" stroke="${stroke}" stroke-width="${MARK_WIDTH}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;

/** The edge of the desk: a circle of radius 598 around 320, 826, on which `motion` moves the spark. */
const DESK = { x: 320, y: 826, r: 598 };
const onDesk = (radius: number, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return `${(DESK.x + radius * Math.sin(a)).toFixed(2)} ${(DESK.y - radius * Math.cos(a)).toFixed(2)}`;
};

function horizon(scheme: Scheme) {
  const c = colors[scheme];
  // A woven cloth on the desk: threads along the edge, over and under the threads that cross them.
  let weave = "";
  for (let row = 0; row < 17; row++) {
    const r = DESK.r - 7 - row * 9.5;
    const step = 1.15;
    const dash = (r * step * Math.PI) / 180;
    weave += `<path d="M${onDesk(r, -36)}A${r} ${r} 0 0 1 ${onDesk(r, 36)}" stroke="${c.weave[row % 4 === 3 ? 1 : 0]}" stroke-width="1.5" stroke-dasharray="${dash * 0.72} ${dash * 1.28}" stroke-dashoffset="${row % 2 ? dash : 0}"/>`;
  }
  for (let i = -31; i <= 31; i++) {
    const a = i * 1.15;
    weave += `<path d="M${onDesk(DESK.r - 3, a)}L${onDesk(DESK.r - 165, a)}" stroke="${c.weave[0]}" stroke-width=".5" opacity=".5"/>`;
  }
  return svg(
    1920,
    1140,
    "0 0 640 380",
    `<defs>
      <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glow[0]}"/><stop offset=".38" stop-color="${c.glow[1]}" stop-opacity=".62"/><stop offset=".72" stop-color="${c.glow[2]}" stop-opacity=".3"/><stop offset="1" stop-color="${c.background}" stop-opacity="0"/></radialGradient>
      <linearGradient id="desk" x1="0" y1="228" x2="0" y2="380" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.desk[0]}"/><stop offset=".5" stop-color="${c.desk[1]}"/><stop offset="1" stop-color="${c.desk[2]}"/></linearGradient>
      <linearGradient id="fade" x1="0" y1="226" x2="0" y2="372" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
      <linearGradient id="sides" x1="0" x2="640" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.background}"/><stop offset=".22" stop-color="${c.background}" stop-opacity="0"/><stop offset=".78" stop-color="${c.background}" stop-opacity="0"/><stop offset="1" stop-color="${c.background}"/></linearGradient>
      <mask id="down"><rect width="640" height="380" fill="url(#fade)"/></mask>
      <clipPath id="top"><circle cx="${DESK.x}" cy="${DESK.y}" r="${DESK.r}"/></clipPath>
      <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3"/></filter>
    </defs>
    <rect width="640" height="380" fill="${c.background}"/>
    <ellipse cx="320" cy="236" rx="290" ry="196" fill="url(#glow)" opacity="${c.glowOpacity}"/>
    <circle cx="${DESK.x}" cy="${DESK.y}" r="${DESK.r}" fill="url(#desk)"/>
    <g clip-path="url(#top)" mask="url(#down)" fill="none" opacity="${c.weaveOpacity}">${weave}</g>
    <circle cx="${DESK.x}" cy="${DESK.y}" r="${DESK.r}" fill="none" stroke="${c.edge}" stroke-width="5" opacity=".45" filter="url(#soft)"/>
    <circle cx="${DESK.x}" cy="${DESK.y}" r="${DESK.r}" fill="none" stroke="${c.edge}" stroke-width="1.6"/>
    <rect width="640" height="380" fill="url(#sides)"/>`,
  );
}

/** Three threads around the mark. The ellipses are those on which `motion` moves the lights. */
function orbits(scheme: Scheme) {
  const c = colors[scheme];
  const ellipses = [
    [322, 155, 185, 44, -18, 1.3],
    [312, 159, 215, 68, 14, 0.9],
    [322, 156, 254, 66, -13, 0.8],
  ];
  const body = ellipses
    .map(([x, y, a, b, tilt, width], i) => {
      const common = `cx="${x}" cy="${y}" rx="${a}" ry="${b}" transform="rotate(${tilt} ${x} ${y})" fill="none" stroke="url(#t${i})"`;
      // Two strands, one of them in short stitches, so that the line reads as a thread.
      return `<ellipse ${common} stroke-width="${width}" opacity=".5"/><ellipse ${common} stroke-width="${width! * 1.5}" stroke-dasharray="5 2.4"/>`;
    })
    .join("");
  const gradients = c.threads
    .map(
      (color, i) =>
        `<linearGradient id="t${i}" x1="${i === 1 ? 1 : 0}" y1="0" x2="${i === 1 ? 0 : 1}" y2="0"><stop offset="0" stop-color="${color}" stop-opacity=".12"/><stop offset=".6" stop-color="${color}" stop-opacity=".9"/><stop offset="1" stop-color="${color}" stop-opacity=".45"/></linearGradient>`,
    )
    .join("");
  return svg(
    1920,
    810,
    "0 0 640 270",
    `<defs>${gradients}<mask id="above"><rect width="640" height="270" fill="#fff"/><circle cx="${DESK.x}" cy="${DESK.y}" r="${DESK.r}" fill="#000"/></mask></defs><g mask="url(#above)">${body}</g>`,
  );
}

function light(scheme: Scheme) {
  const c = colors[scheme];
  return svg(
    192,
    192,
    "0 0 64 64",
    `<defs><radialGradient id="g"><stop offset="0" stop-color="${c.threads[0]}" stop-opacity=".75"/><stop offset=".35" stop-color="${c.threads[0]}" stop-opacity=".28"/><stop offset="1" stop-color="${c.threads[0]}" stop-opacity="0"/></radialGradient></defs><circle cx="32" cy="32" r="31" fill="url(#g)"/><circle cx="32" cy="32" r="4" fill="${c.bead}"/>`,
  );
}

const trail = (scheme: Scheme) =>
  svg(
    240,
    12,
    "0 0 80 4",
    `<defs><linearGradient id="g"><stop offset="0" stop-color="${colors[scheme].threads[0]}" stop-opacity="0"/><stop offset="1" stop-color="${colors[scheme].threads[0]}"/></linearGradient></defs><rect y="1" width="80" height="2" rx="1" fill="url(#g)"/>`,
  );

/** The bead that runs along the edge of the desk. */
function spark(scheme: Scheme) {
  const c = colors[scheme];
  return svg(
    384,
    132,
    "0 0 128 44",
    `<defs><radialGradient id="g"><stop offset="0" stop-color="${c.threads[2]}" stop-opacity=".85"/><stop offset=".4" stop-color="${c.threads[0]}" stop-opacity=".3"/><stop offset="1" stop-color="${c.threads[0]}" stop-opacity="0"/></radialGradient></defs>
    <ellipse cx="64" cy="22" rx="62" ry="13" fill="url(#g)"/><circle cx="64" cy="22" r="20" fill="url(#g)"/>
    <circle cx="64" cy="22" r="5.4" fill="none" stroke="${c.bead}" stroke-width="2.4"/><circle cx="64" cy="22" r="1.7" fill="${c.bead}"/>`,
  );
}

function mark(scheme: Scheme) {
  const c = colors[scheme];
  const stops = (list: readonly string[]) =>
    list.map((color, i) => `<stop offset="${i / (list.length - 1)}" stop-color="${color}"/>`).join("");
  const depth = [4, 3, 2, 1]
    .map((y) => `<g transform="translate(${y * 0.18} ${y * 0.8})">${thread("url(#side)")}</g>`)
    .join("");
  return svg(
    420,
    324,
    "0 0 140 108",
    `<defs><linearGradient id="face" x1="0" y1="4" x2="0" y2="56" gradientUnits="userSpaceOnUse">${stops(c.face)}</linearGradient><linearGradient id="side" x1="0" y1="0" x2="94" y2="0" gradientUnits="userSpaceOnUse">${stops(c.side)}</linearGradient></defs>
    <g transform="translate(13 20) scale(1.213)">${depth}${thread("url(#face)")}</g>`,
  );
}

/** The mark in one or two flat colors, `width` of the 100 units of a square wide. */
function square(size: number, width: number, stroke: string, background = "", bead = "") {
  const scale = width / 93;
  const place = `translate(${50 - 47 * scale} ${50 - 32.5 * scale}) scale(${scale})`;
  return svg(
    size,
    size,
    "0 0 100 100",
    `${background}<g transform="${place}">${thread(stroke)}${bead && `<circle cx="47" cy="27.5" r="6" fill="${bead}"/>`}</g>`,
  );
}
const plain = (from: string, to: string) =>
  `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100" height="100" fill="url(#b)"/>`;
const ink = plain("#3a2419", "#160d08");

const pictures: Record<string, string> = {
  "brand/icon.png": square(1024, 66, "#fff4df", ink, "#ff9a5c"),
  // Android shows the middle 66 of 108 dp for sure.
  "brand/icon-foreground.png": square(432, 46, "#fff4df", "", "#ff9a5c"),
  // 144 dp on Android up to 11 and 144 pt on iOS. Android 12 cuts a circle out of it.
  "brand/splash.png": square(432, 52, "#1d1511", "", "#e27a3a"),
  "brand/mark.png": square(180, 68, "#fff4df", ink, "#ff9a5c"),
  "android-icon-foreground.png": square(432, 46, "#ffffff"),
  "android-icon-mark.png": square(432, 46, "#ffffff"),
  "android-icon-background-dev.png": svg(432, 432, "0 0 100 100", plain("#2f7d73", "#174b45")),
  "android-icon-background-nightly.png": svg(432, 432, "0 0 100 100", ink),
  "android-notification-icon.png": square(96, 88, "#ffffff"),
};
const welcome = {} as Record<Scheme, Record<(typeof layers)[number]["name"], string>>;
for (const scheme of ["dark", "light"] as const) {
  const folder = scheme === "dark" ? "welcome-motion" : "welcome-motion/light";
  const art = {
    horizon: horizon(scheme),
    orbits: orbits(scheme),
    mark: mark(scheme),
    light: light(scheme),
    trail: trail(scheme),
    spark: spark(scheme),
  };
  welcome[scheme] = art;
  for (const [name, picture] of Object.entries(art))
    pictures[`${folder}/${name}.${name === "horizon" ? "jpg" : "png"}`] = picture;
}

/** The layers of Welcome as `motion` places them at `ms`, `down` units lower, in one picture. */
const composite = (scheme: Scheme, ms: number, down = 0) => ({
  background: colors[scheme].background,
  layers: layers.map((layer) => ({
    source: welcome[scheme][layer.name],
    width: layer.width,
    height: layer.height,
    ...motion(layer, ms),
    down,
  })),
});
const composites = {
  "splash/welcome-dark.png": composite("dark", 0),
  "splash/welcome-light.png": composite("light", 0),
  "welcome.jpg": composite("dark", 2200),
};

const page = `<!doctype html><pre id="out"></pre><script>
const pictures = ${JSON.stringify(pictures)}, composites = ${JSON.stringify(composites)}, out = {};
const load = async (text) => { const image = new Image(); image.src = "data:image/svg+xml," + encodeURIComponent(text); await image.decode(); return image; };
const canvas = (width, height) => { const c = document.createElement("canvas"); c.width = width; c.height = height; return c; };
const save = (c, name) => { out[name] = c.toDataURL(name.endsWith(".jpg") ? "image/jpeg" : "image/png", 0.86).split(",")[1]; };
(async () => {
  for (const [name, text] of Object.entries(pictures)) {
    const image = await load(text), c = canvas(image.width, image.height);
    c.getContext("2d").drawImage(image, 0, 0);
    save(c, name);
  }
  for (const [name, { background, layers }] of Object.entries(composites)) {
    const c = canvas(1920, 1140), g = c.getContext("2d");
    g.fillStyle = background; g.fillRect(0, 0, 1920, 1140);
    for (const l of layers) {
      const image = await load(l.source);
      g.setTransform(3, 0, 0, 3, 0, 0); g.globalAlpha = l.opacity;
      g.translate(l.x + l.width / 2, l.y + l.down + l.height / 2); g.rotate(l.rotation); g.scale(l.scaleX, l.scaleY);
      g.drawImage(image, -l.width / 2, -l.height / 2, l.width, l.height);
    }
    save(c, name);
  }
  document.querySelector("#out").textContent = "BEGIN" + JSON.stringify(out) + "END";
})().catch((error) => { document.querySelector("#out").textContent = "FAILED " + error; });
</script>`;

const work = mkdtempSync(join(tmpdir(), "brand-art-"));
try {
  const file = join(work, "page.html");
  writeFileSync(file, page);
  const dom = execFileSync(
    chrome,
    ["--headless", "--disable-gpu", "--virtual-time-budget=20000", "--dump-dom", `--user-data-dir=${join(work, "profile")}`, pathToFileURL(file).href],
    { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 },
  );
  const found = /BEGIN(\{.*\})END<\/pre>/s.exec(dom)?.[1];
  if (!found) throw new Error(`the browser drew nothing: ${/FAILED[^<]*/.exec(dom)?.[0] ?? "no output"}`);
  writeFileSync(join(assets, "widget/T3Mark.svg"), svg(111, 74, "-8.5 -8.5 111 74", thread("black")) + "\n");
  for (const [name, data] of Object.entries(JSON.parse(found) as Record<string, string>)) {
    const target = join(assets, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(data, "base64"));
    console.log(`wrote assets/${name}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
