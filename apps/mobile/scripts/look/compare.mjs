// Compare the original release and debug port on the same emulator with synthetic data.
//   node compare.mjs <out folder> <orig|port|table> <server address as the emulator sees it> <first|rest>
// "first" is start, pairing and the thread list: exit 7 at the first one that fails. "rest" is all the others: exit 7 if its first five fail.
// Each step starts at the thread list by itself, so one that fails costs one picture and not the rest.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
const [, , out, which, server, part] = process.argv;
const ORDER = ["light", "dark", "wide"];
if (which === "table") {
  table();
  process.exit(0);
}
const APP = { orig: "com.t3tools.t3code.preview", port: "dev.bakenative.threaddesk" }[which];
if (!APP || !server || !["first", "rest"].includes(part) || !process.env.ANDROID_SERIAL)
  throw new Error("see the head of this file");
const adb = (...a) =>
  NodeChildProcess.execFileSync(process.env.ADB, ["-s", process.env.ANDROID_SERIAL, ...a], {
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  });
const sh = (c) => adb("shell", c).toString().replace(/\r/g, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (s) =>
  s
    .replace(/&#10;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
function tree() {
  for (let i = 0; ; i++) {
    const x = adb("exec-out", "uiautomator", "dump", "/dev/tty").toString();
    if (x.includes("<hierarchy"))
      return [...x.matchAll(/<node ([^>]*)>/g)]
        .map(([, m]) => {
          const g = (k) => new RegExp(`(?:^| )${k}="([^"]*)"`).exec(m)?.[1] ?? "";
          const [l, t, r, b] = g("bounds").match(/-?\d+/g).map(Number);
          return {
            name: plain(g("content-desc") || g("text")),
            pkg: g("package"),
            cls: g("class").split(".").pop(),
            l,
            t,
            r,
            b,
            tap: g("clickable") === "true",
            on: g("enabled") === "true",
          };
        })
        .filter((n) => n.b > n.t && n.r > n.l);
    if (i > 4) throw new Error("the screen tells nothing: " + x.slice(0, 200)); // a moving screen has no idle moment
  }
}
const find = (re) => {
  const f = tree().filter((n) => n.pkg === APP && re.test(n.name));
  return f.filter((n) => n.tap).at(-1) ?? f.at(-1);
};
async function until(re, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const n = find(re);
    if (n) return n;
    if (Date.now() > end) throw new Error(`not there: ${re}`);
    await sleep(400);
  }
}
const at = (n) => `${(n.l + n.r) >> 1} ${(n.t + n.b) >> 1}`;
async function tap(re, ms) {
  sh(`input tap ${at(await until(re, ms))}`);
  await sleep(1300);
}
async function hold(re) {
  const p = at(await until(re));
  sh(`input swipe ${p} ${p} 900`);
  await sleep(1300);
}
async function type(re, text) {
  await tap(re);
  sh(`input text '${text}'`);
  await sleep(600);
}
const back = async () => {
  sh("input keyevent 4");
  await sleep(900);
};
let mode = "light";
async function shot(name) {
  await sleep(900);
  const base = NodePath.join(out, `${mode}-${name}-${which}`);
  NodeFS.writeFileSync(base + ".png", adb("exec-out", "screencap", "-p"));
  const nodes = tree();
  NodeFS.writeFileSync(base + ".json", JSON.stringify(nodes.filter((n) => n.name)));
  console.log(`  picture ${mode}-${name}, ${nodes.filter((n) => n.name).length} named`);
}
async function open() {
  sh(`am force-stop ${APP}`);
  sh(`monkey -p ${APP} -c android.intent.category.LAUNCHER --pct-syskeys 0 1`);
  await sleep(4500);
}
async function list() {
  await open();
  for (let i = 0; i < 5; i++) {
    if (find(/Cache the product/)) return;
    const n = find(/^(Chats|Threads|Home)\b/);
    if (n) {
      sh(`input tap ${at(n)}`);
      await sleep(1500);
    } else await back();
  }
  await until(/Cache the product/);
}
// A row of a long page: look, scroll on, look again. Never at the lowest edge, where the bar covers it.
async function row(re) {
  for (let i = 0; i < 6 && !find(re); i++) {
    const [, w, h] = /(\d+)x(\d+)/.exec(sh("wm size").trim().split("\n").at(-1)).map(Number);
    sh(`input swipe ${w >> 1} ${Math.round(h * 0.65)} ${w >> 1} ${Math.round(h * 0.35)} 500`);
    await sleep(1000);
  }
  await tap(re, 4000);
}
const failed = [];
let steps = 0;
// ONLY=threads,review looks at these steps alone, in every mode. The first part always runs whole.
const only = part === "first" ? undefined : process.env.ONLY?.split(",");
async function step(name, run) {
  if (only && !only.includes(name)) return;
  steps++;
  try {
    console.log(`${which} ${mode} ${name}`);
    await run();
  } catch (e) {
    failed.push(`${mode}/${name}`);
    console.log(`  MISSED ${name}: ${String(e.message).split("\n")[0].slice(0, 160)}`);
    try {
      console.log(
        "  on the screen: " +
          [
            ...new Set(
              tree()
                .map((n) => n.name)
                .filter(Boolean),
            ),
          ]
            .join(" | ")
            .slice(0, 700),
      );
      NodeFS.writeFileSync(
        NodePath.join(out, `${mode}-${name}-${which}-MISSED.png`),
        adb("exec-out", "screencap", "-p"),
      );
    } catch {}
    if (part === "first" || (steps === 5 && failed.length === 5)) {
      console.log(`${which}: ended after ${steps} step(s)`);
      process.exit(7);
    }
  }
}
// The row "Chat" of the settings, not the tab "Chats".
const cut = (s) => new RegExp(`^${s}(?!s)`);
async function screens(all) {
  await step("threads", async () => {
    await list();
    await shot("threads");
  });
  await step("row-menu", async () => {
    await list();
    await hold(/Cache the product/);
    await shot("row-menu");
  });
  await step("search", async () => {
    await list();
    await tap(/^Search/);
    await shot("search");
  });
  await step("thread", async () => {
    await list();
    await tap(/Cache the product/);
    await until(/Ask anything|Message|Follow up/);
    await shot("thread");
  });
  await step("composer", async () => {
    await tap(/Ask anything|Message|Follow up/);
    await shot("composer");
    sh("input text 'one%stwo'");
    sh("input keyevent 66");
    sh("input text 'three'");
    await shot("composer-two-lines");
    // Both apps keep what is written, and the next look finds the field by its empty text.
    sh(`input keyevent ${"67 ".repeat(16)}`);
    await until(/Ask anything|Message|Follow up/, 5000);
    await sleep(1500);
  });
  await step("thread-menu", async () => {
    await list();
    await tap(/Cache the product/);
    await tap(/^(Git controls|More)/);
    await shot("thread-menu");
  });
  await step("usage", async () => {
    await list();
    await tap(/^Usage/);
    await sleep(1500);
    await shot("usage");
  });
  await step("review", async () => {
    if (!find(/^Review changes/)) {
      await list();
      await tap(/Cache the product/);
      await tap(/^(Git controls|More)/);
    }
    await tap(/^Review changes/);
    await sleep(2500);
    await shot("review");
  });
  await step("failed-thread", async () => {
    await list();
    await tap(/Upgrade the database/);
    await shot("failed-thread");
  });
  await step("approval", async () => {
    await list();
    await tap(/Fix the login/);
    await sleep(1500);
    await shot("approval");
  });
  await step("new-thread", async () => {
    await list();
    await tap(/^New (thread|task|chat)/);
    await shot("new-thread");
  });
  await step("settings", async () => {
    await list();
    await tap(/^Settings/);
    await shot("settings");
  });
  if (all)
    for (const page of ["General", "Appearance", "Chat", "Thread rows", "Environments", "About"])
      await step(`settings-${page.replace(" ", "-").toLowerCase()}`, async () => {
        await list();
        await tap(/^Settings/);
        await row(cut(page));
        await shot(`settings-${page.replace(" ", "-").toLowerCase()}`);
      });
}
NodeFS.mkdirSync(out, { recursive: true });
sh("cmd uimode night no");
sh("wm size reset; wm density reset");
if (part === "first") {
  await step("start", async () => {
    sh(`monkey -p ${APP} -c android.intent.category.LAUNCHER --pct-syskeys 0 1`);
    await sleep(300);
    NodeFS.writeFileSync(
      NodePath.join(out, `light-launch-${which}.png`),
      adb("exec-out", "screencap", "-p"),
    );
    await sleep(8000);
    await shot("start");
  });
  await step("pair", async () => {
    for (let i = 0; i < 4 && !find(/^Address$/); i++)
      await tap(/^(Connect locally instead|Add environment)$/);
    await shot("pair");
    await type(/^Address$/, server);
    await type(/^(Code|Pairing code)$/, "TESTCODE");
    sh("input keyevent 111");
    await sleep(500);
    await shot("pair-filled");
    await tap(/^Add environment$/);
    await sleep(1500);
    if (find(/Connect anyway/)) {
      await shot("clear-text-notice");
      await tap(/Connect anyway/);
    }
    await sleep(4000);
    await shot("paired");
  });
  await step("threads", async () => {
    await list();
    await shot("threads");
  });
  console.log(`${which}: start, pairing and thread list work`);
  process.exit(0);
}
await screens(true);
mode = "dark";
sh("cmd uimode night yes");
await screens(true);
mode = "wide";
sh(
  "cmd uimode night no; wm size 1600x2560; wm density 320; settings put system accelerometer_rotation 0; settings put system user_rotation 1",
);
await sleep(2500);
await screens(false);
sh("wm size reset; wm density reset; settings put system user_rotation 0");
console.log(
  failed.length
    ? `${which}: missed ${failed.length}: ${failed.join(", ")}`
    : `${which}: every step done`,
);

// One line for each named thing that stands or measures otherwise, in dp; the pictures tell the rest.
function table() {
  const files = NodeFS.readdirSync(out)
    .filter((n) => n.endsWith("-orig.json"))
    .sort((a, b) => ORDER.indexOf(a.split("-")[0]) - ORDER.indexOf(b.split("-")[0]));
  for (const f of files) {
    const p = f.replace("-orig.json", "-port.json");
    const screen = f.replace("-orig.json", "");
    if (!NodeFS.existsSync(NodePath.join(out, p))) {
      console.log(`${screen}: no picture of the port`);
      continue;
    }
    const read = (n) =>
      JSON.parse(NodeFS.readFileSync(NodePath.join(out, n), "utf8")).filter(
        (x) => x.pkg !== "com.android.systemui" && !/inputmethod/.test(x.pkg),
      );
    const png = NodeFS.readFileSync(NodePath.join(out, f.replace(".json", ".png")));
    const dp = f.startsWith("wide") ? 2 : Number(process.env.DP ?? png.readUInt32BE(16) / 411.43);
    const o = read(f),
      q = read(p),
      key = (x) => x.name.replace(/\s+/g, " ").trim(),
      used = new Set(),
      lines = [];
    for (const a of o) {
      const b = q.find((x) => !used.has(x) && key(x) === key(a));
      if (!b) {
        lines.push(`only in the original: "${key(a).slice(0, 60)}" ${a.cls}`);
        continue;
      }
      used.add(b);
      const d = [b.l - a.l, b.t - a.t, b.r - b.l - a.r + a.l, b.b - b.t - a.b + a.t].map(
        (v) => Math.round((v / dp) * 10) / 10,
      );
      if (d.some((v) => Math.abs(v) >= 1))
        lines.push(`"${key(a).slice(0, 60)}": x ${d[0]}, y ${d[1]}, width ${d[2]}, height ${d[3]}`);
    }
    for (const b of q)
      if (!used.has(b)) lines.push(`only in the port: "${key(b).slice(0, 60)}" ${b.cls}`);
    console.log(
      `${screen}: ${o.length} named in the original, ${q.length} in the port, ${lines.length} differ`,
    );
    for (const l of lines.slice(0, 40)) console.log("  " + l);
  }
}
