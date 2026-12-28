import * as NodePath from "node:path";

import { expect, it, vi } from "vite-plus/test";

import { developmentFlag, materialFiles, targetOf } from "./bake-plugins.ts";

const app = NodePath.resolve(import.meta.dirname, "..").replaceAll("\\", "/");
const bundle = (target: string) => ({
  environment: { config: { define: { "import.meta.env.BAKE_TARGET": JSON.stringify(target) } } },
});
const toolbar = (target: string) =>
  materialFiles.resolveId.call(bundle(target), "./Toolbar", `${app}/src/components/ui/AppBar.tsx`);

it("gives desktop and the browser Android's files, and leaves phones to bake", () => {
  for (const target of ["web", "mac", "windows"])
    expect(toolbar(target)).toBe(`${app}/src/components/ui/Toolbar.android.tsx`);
  for (const target of ["ios", "android"]) expect(toolbar(target)).toBeUndefined();
});

it("says ios only in an iOS bundle", () => {
  const platform = (target: string) =>
    developmentFlag.transform.call(bundle(target), "process.env.EXPO_OS", `${app}/src/App.tsx`)
      ?.code;
  expect(platform("ios")).toBe('"ios"');
  for (const target of ["web", "mac", "windows", "android"])
    expect(platform(target)).toBe('"android"');
});

it("stops when the target is not known", () => {
  expect(() => targetOf({})).toThrow("which target");
});

it("uses the drawn menu only in the browser preview of iOS", () => {
  vi.stubEnv("APP_LOOK", "ios");
  try {
    const resolve = (target: string, source: string) =>
      materialFiles.resolveId.call(bundle(target), source, `${app}/src/components/ui/AppBar.tsx`);
    expect(resolve("web", "./Menu")).toBe(`${app}/src/components/ui/Menu.android.tsx`);
    expect(resolve("web", "./FilePreviewModal")).toBeUndefined();
    expect(resolve("ios", "./Menu")).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps Android native adapters out of Material builds on other hosts", () => {
  for (const target of ["web", "mac", "windows"]) {
    const result = materialFiles.resolveId.call(
      bundle(target),
      "../platform/absent/pdf",
      `${app}/src/components/PdfPreview.android.tsx`,
    );
    expect(result).toBeUndefined();
  }
});

it("uses the browser video player for fullscreen previews with either look", () => {
  try {
    for (const look of ["ios", "android"]) {
      vi.stubEnv("APP_LOOK", look);
      const importer = `${app}/src/components/ComposerContextSheet.tsx`;
      const resolve = (target: string, source: string) =>
        materialFiles.resolveId.call(bundle(target), source, importer);
      expect(resolve("web", "./ui/VideoPreviewModal")).toBe(
        `${app}/src/components/ui/VideoPreviewModal.android.tsx`,
      );
      expect(resolve("web", "../platform/absent/video")).toBeUndefined();
      expect(resolve("ios", "./ui/VideoPreviewModal")).toBeUndefined();
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it("uses drawn alternatives for SwiftUI controls in the browser without switching the whole app", () => {
  vi.stubEnv("APP_LOOK", "ios");
  try {
    const importer = app + "/src/App.tsx";
    for (const name of [
      "components/ui/AppSymbol",
      "components/ui/NumberField",
      "components/ui/Progress",
      "components/ui/SliderRow",
      "features/threads/CustomSnoozeSheet",
    ]) {
      expect(materialFiles.resolveId.call(bundle("web"), "./" + name, importer), name).toBe(
        app + "/src/" + name + ".android.tsx",
      );
      expect(materialFiles.resolveId.call(bundle("ios"), "./" + name, importer)).toBeUndefined();
    }
    expect(toolbar("web")).not.toBe(app + "/src/components/ui/Toolbar.android.tsx");
  } finally {
    vi.unstubAllEnvs();
  }
});
