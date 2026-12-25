import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

const shell = join(import.meta.dirname, "../ios");
const plist = (body: string) => `<plist version="1.0"><dict>${body}</dict></plist>`;
const clearText =
  "<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ios-plist-"));
});
afterEach(() => rmSync(folder, { recursive: true }));

function check(configuration: string, body: string | null) {
  const file = join(folder, "Info.plist");
  if (body !== null) writeFileSync(file, plist(body));
  return spawnSync("sh", [join(shell, "check-https-only.sh"), configuration, file]).status;
}

it("fails a release that permits clear text, also only in the local network", () => {
  expect(check("Release", clearText)).toBe(1);
  expect(check("Debug", clearText)).toBe(0);
  expect(check("Release", "<key>CFBundleName</key><string>x</string>")).toBe(0);
});

it("fails a release whose Info.plist is not there", () => {
  expect(check("Release", null)).toBe(1);
});

it("is part of every build of the shell, which itself permits nothing", () => {
  const project = readFileSync(join(shell, "project.yml"), "utf8");
  expect(project).toContain("check-https-only.sh");
  expect(project).not.toContain("NSAppTransportSecurity");
});
