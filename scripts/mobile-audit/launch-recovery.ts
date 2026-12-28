// Run with node scripts/mobile-audit/launch-recovery.ts <mobile web build> [chromium].
import * as NodeAssert from "node:assert/strict";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { chromium } from "playwright-core";

const output = process.argv[2];
if (!output) throw new Error("Pass the mobile web build directory.");
const path = await Effect.runPromise(Effect.provide(Path.Path, NodePath.layer));
const root = path.resolve(output);
const executablePath = process.argv[3];
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  for (const chunk of ["launch", "MainApp"]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      serviceWorkers: "block",
    });
    let navigations = 0;
    let failures = 0;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.routeWebSocket("**/*", (socket) => socket.close());
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://local.test") return route.abort();
      if (route.request().isNavigationRequest() && route.request().frame() === page.mainFrame()) {
        navigations++;
      }
      // The browser can request the same module for preload and import.
      if (
        navigations === 1 &&
        url.pathname.startsWith("/assets/" + chunk + "-") &&
        url.pathname.endsWith(".js")
      ) {
        failures++;
        return route.fulfill({ status: 503 });
      }
      const file = path.resolve(root, decodeURIComponent(url.pathname.slice(1)) || "index.html");
      if (!file.startsWith(root + path.sep)) return route.abort();
      return route.fulfill({ path: file });
    });
    page.setDefaultTimeout(10000);
    await page.goto("https://local.test/");
    await page.getByRole("alert").filter({ hasText: "B3Code could not start." }).waitFor();
    NodeAssert.ok(failures > 0);
    await page.getByRole("button", { name: "Reload B3Code" }).click();
    await page.getByText("No environments connected", { exact: true }).first().waitFor();
    await page.getByText("Settings", { exact: true }).click();
    await page.getByText("Appearance", { exact: true }).waitFor();
    NodeAssert.equal(navigations, 2);
    NodeAssert.deepEqual(errors, []);
    await page.close();
    await Effect.runPromise(
      Effect.log(chunk + " recovered after " + failures + " failed request(s) and one reload"),
    );
  }
} finally {
  await browser.close();
}
