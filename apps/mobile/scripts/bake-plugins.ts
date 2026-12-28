import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { transformAsync } from "@babel/core";
import { lowerTaggedTemplates, precomputeMessages } from "@generaltranslation/compiler/babel";
import reactCompiler from "babel-plugin-react-compiler";

const app = NodePath.resolve(import.meta.dirname, "..").replaceAll("\\", "/");
const ownFile = (id: string) => {
  const file = id.split("?")[0]!.replaceAll("\\", "/");
  return file.startsWith(`${app}/`) && !file.includes("/node_modules/") ? file : undefined;
};

/** What a hook gets as `this` from the bundler. */
interface BundlerContext {
  readonly environment?: { readonly config: { readonly define?: Record<string, unknown> } };
}

/** The target of this bundle: one command can build several, and bake tells each bundle its own. */
export function targetOf(context: unknown): string {
  const target = (context as BundlerContext).environment?.config.define?.[
    "import.meta.env.BAKE_TARGET"
  ];
  if (typeof target !== "string") throw new Error("bake did not say which target it builds.");
  return JSON.parse(target);
}

/**
 * `APP_LOOK=ios bake dev --target web` shows the iOS look in a browser, to find faults without a
 * simulator. The parts that SwiftUI draws are empty there.
 */
const hasIosLook = (target: string) =>
  target === "ios" || (target === "web" && process.env.APP_LOOK === "ios");

// Keep the iOS layout in browser previews, but choose real controls for surfaces
// that would need SwiftUI or a native fullscreen video player.
const browserControls = new Set(
  [
    "components/ui/AppSymbol",
    "components/ui/Menu",
    "components/ui/NumberField",
    "components/ui/Progress",
    "components/ui/SliderRow",
    "components/ui/VideoPreviewModal",
    "features/threads/CustomSnoozeSheet",
  ].map((name) => NodePath.resolve(app, "src", name)),
);

/**
 * The app has two looks: iOS, and Android's Material one. Desktop and the browser take Android's,
 * whose controls and icons this app draws itself. bake gives Android and iOS their own files.
 */
export const materialFiles = {
  name: "app-material-files",
  enforce: "pre" as const,
  resolveId(this: unknown, source: string, importer: string | undefined) {
    const target = targetOf(this);
    if (target === "ios" || target === "android" || !importer) return;
    const iosLook = hasIosLook(target);
    if (iosLook && source === "@bake-native/react/ui/swift-ui")
      return `${app}/scripts/swift-ui-preview.tsx`;
    if (!source.startsWith(".")) return;
    const from = ownFile(importer);
    if (from === undefined) return;
    const base = NodePath.resolve(NodePath.dirname(from), source);
    // A host adapter requires its own platform, even when the screen uses the Material look.
    if (base.startsWith(NodePath.resolve(app, "src/platform") + NodePath.sep)) return;
    if (iosLook && browserControls.has(base)) return (base + ".android.tsx").replaceAll("\\", "/");
    for (const suffix of iosLook ? [".ios.tsx", ".ios.ts"] : [".android.tsx", ".android.ts"])
      if (NodeFS.existsSync(base + suffix)) return (base + suffix).replaceAll("\\", "/");
    return;
  },
};

/**
 * gt-react's file for browsers writes the language to `<html lang>` and to cookies. A native bundle
 * takes the package's plain file, whose provider does not load translations: `src/platform/gt-react.ts`
 * adds one that does.
 */
export const nativeGtReact = {
  name: "app-native-gt-react",
  enforce: "pre" as const,
  resolveId(this: unknown, source: string, importer?: string) {
    const own = `${app}/src/platform/gt-react.ts`;
    if (source !== "gt-react" || targetOf(this) === "web") return undefined;
    return importer?.replaceAll("\\", "/").endsWith("/src/platform/gt-react.ts") ? undefined : own;
  },
};

/** Turns the pictures and data upstream loads with `require("./x.png")` into imports. */
export const assetRequires = {
  name: "app-asset-requires",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    const file = ownFile(id);
    if (file === undefined || !/\.tsx?$/.test(file) || !code.includes("require(")) return;
    const names = new Map<string, string>();
    const next = code.replace(
      /\brequire\("([^"]+\.(?:png|jpg|json|xml))"\)/g,
      (_whole, source: string) => {
        if (!names.has(source)) names.set(source, `__asset${names.size}`);
        return names.get(source)!;
      },
    );
    if (names.size === 0) return;
    const imports = [...names].map(([source, name]) => `import ${name} from "${source}";`);
    // One line, so the lines of the file keep their numbers.
    return { code: `${imports.join("")}${next}`, map: null };
  },
};

/** The licences of what the app ships, which its About page lists: upstream's generator writes them. */
export const licenses = {
  name: "app-licenses",
  enforce: "pre" as const,
  resolveId: (id: string) =>
    id === "@t3tools/mobile-third-party-licenses" ? "\0app-licenses" : undefined,
  async load(id: string) {
    if (id !== "\0app-licenses") return;
    const { generateThirdPartyLicenseManifest } =
      await import("../../../scripts/lib/third-party-licenses.ts");
    const manifest = await generateThirdPartyLicenseManifest({
      configFile: NodePath.join(app, "../../third-party-licenses.config.json"),
      packageManifests: [{ bundle: "mobile", path: NodePath.join(app, "package.json") }],
    });
    return `export default ${JSON.stringify(manifest)};`;
  },
};

/** The scripts for the web views of a device and of a browser, which are not in this version. */
export const absentScripts = {
  name: "app-absent-scripts",
  enforce: "pre" as const,
  resolveId: (id: string) =>
    /^@t3tools\/mobile-(device|preview)-stream$/.test(id) ? "\0app-absent-script" : undefined,
  load: (id: string) => (id === "\0app-absent-script" ? 'export default "";' : undefined),
};

/** Upstream's bundler defines these: a development build, and the app's public build settings. */
export const developmentFlag = {
  name: "app-development-flag",
  enforce: "pre" as const,
  transform(this: unknown, code: string, id: string) {
    if (ownFile(id) === undefined || !/__DEV__|process\.env\./.test(code)) return;
    const iosLook = hasIosLook(targetOf(this));
    return {
      code: code
        .replace(/\b__DEV__\b/g, String(process.argv.includes("dev")))
        .replace(
          /\bprocess\.env\.(EXPO_PUBLIC_\w+|EXPO_OS)\b/g,
          (_, name: string) =>
            JSON.stringify(
              name === "EXPO_OS" ? (iosLook ? "ios" : "android") : process.env[name],
            ) ?? "undefined",
        ),
      map: null,
    };
  },
};

/** Gives an Android vector drawable as `{ viewBox, paths }`, which src/platform/compose.tsx draws. */
export const vectorDrawables = {
  name: "app-vector-drawables",
  enforce: "pre" as const,
  load(id: string) {
    const file = ownFile(id);
    if (file === undefined || !file.endsWith(".xml")) return;
    const xml = NodeFS.readFileSync(file, "utf8");
    const attribute = (text: string, name: string) =>
      new RegExp(`android:${name}="([^"]*)"`).exec(text)?.[1];
    const drawable = {
      viewBox: `0 0 ${attribute(xml, "viewportWidth")} ${attribute(xml, "viewportHeight")}`,
      paths: [...xml.matchAll(/<path\b[^>]*>/g)].map(([path]) => ({
        d: attribute(path, "pathData"),
        evenOdd: attribute(path, "fillType") === "evenOdd",
      })),
    };
    return { code: `export default ${JSON.stringify(drawable)};`, map: null };
  },
};

/** Puts the theme of the target, and its `ios:` and `android:` variants, into global.css. */
export const platformVariants = {
  name: "app-platform-variants",
  enforce: "pre" as const,
  transform(this: unknown, code: string, id: string) {
    if (ownFile(id) !== `${app}/global.css`) return;
    const ios = hasIosLook(targetOf(this));
    const variant = (name: string, applies: boolean) =>
      `@custom-variant ${name} (${applies ? "&" : "&.other-platform"});`;
    return {
      code: code
        .replace("./generated-theme.css", `./generated-theme.${ios ? "ios" : "android"}.css`)
        .replace("@platform-variants;", `${variant("ios", ios)}\n${variant("android", !ios)}`),
      map: null,
    };
  },
};

/**
 * React Compiler, as in upstream's build: some of its components count on the compiler to keep a
 * value between renders. GT's plugins run first, because the compiler skips a component that holds
 * a tagged template with a value in it. Types and JSX stay for the bundler.
 *
 * It takes minutes for the whole app, so each result is kept under a hash of what it depends on.
 */
const compiled = `${app}/node_modules/.cache/compiled`;
const compilerVersions = [
  "@babel/core",
  "@generaltranslation/compiler",
  "babel-plugin-react-compiler",
]
  .map(
    (name) =>
      JSON.parse(NodeFS.readFileSync(`${app}/node_modules/${name}/package.json`, "utf8")).version,
  )
  .join();

/** One file through the compiler, without the kept results. */
export async function compileFile(code: string, file: string) {
  const result = await transformAsync(code, {
    filename: file,
    babelrc: false,
    configFile: false,
    sourceMaps: true,
    parserOpts: { plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"] },
    plugins: [precomputeMessages, lowerTaggedTemplates, [reactCompiler, { target: "19" }]],
  });
  return result?.code ? { code: result.code, map: result.map } : undefined;
}

export const compiler = {
  name: "app-react-compiler",
  enforce: "pre" as const,
  async transform(code: string, id: string) {
    const file = ownFile(id);
    if (file === undefined || !/\.tsx?$/.test(file) || file.endsWith(".generated.ts")) return;
    const key = NodeCrypto.createHash("sha256")
      .update([compilerVersions, file.slice(app.length), code].join("\0"))
      .digest("hex");
    const kept = `${compiled}/${key}.json`;
    const found = await NodeFS.promises.readFile(kept, "utf8").catch(() => null);
    if (found !== null) return JSON.parse(found) as { code: string; map: null };
    const output = await compileFile(code, file);
    if (output === undefined) return undefined;
    // Written beside and renamed, so a build that is stopped leaves no half of a file.
    const part = `${kept}.${NodeCrypto.randomUUID()}`;
    await NodeFS.promises.mkdir(compiled, { recursive: true });
    await NodeFS.promises.writeFile(part, JSON.stringify(output));
    // Windows refuses while another build reads the same result, which is then just as good.
    await NodeFS.promises.rename(part, kept).catch(() => NodeFS.promises.rm(part, { force: true }));
    return output;
  },
};
