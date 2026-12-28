// Compiles modules/t3-highlights for the app module native/highlights: `android` with the NDK,
// `ios` with Xcode, or `apple` for iOS and macOS together. Windows builds the same C in its crate.
//
//   node scripts/build-highlights.mts android
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const mobileRoot = NodePath.resolve(import.meta.dirname, "..");
const source = NodePath.join(mobileRoot, "modules/t3-highlights");
const native = NodePath.join(mobileRoot, "native/highlights");
const output = NodePath.join(native, "build");

const sources = [
  "cpp/t3_highlights.c",
  "Vendor/highlights/highlights.c",
  "Vendor/wasm2c/wasm-rt-impl.c",
  "Vendor/wasm2c/wasm-rt-mem-impl.c",
].map((file) => NodePath.join(source, file));

// As in upstream's podspec: the lexer is generated code and stays fast in debug builds, its memory
// needs no signal handlers, and gnu99 keeps the stack counter out of thread-local storage.
const flags = [
  "-std=gnu99",
  "-O2",
  "-fPIC",
  "-DWASM_RT_USE_MMAP=0",
  "-DWASM_RT_MEMCHECK_BOUNDS_CHECK=1",
  "-DWASM_RT_SKIP_SIGNAL_RECOVERY=1",
  ...["cpp", "Vendor", "Vendor/highlights", "Vendor/wasm2c"].map(
    (directory) => `-I${NodePath.join(source, directory)}`,
  ),
];

const run = (command: string, args: readonly string[]) =>
  NodeChildProcess.execFileSync(command, args, { stdio: ["ignore", "pipe", "inherit"] })
    .toString()
    .trim();

function emptyFolder(name: string): string {
  const folder = NodePath.join(output, name);
  NodeFS.rmSync(folder, { recursive: true, force: true });
  NodeFS.mkdirSync(folder, { recursive: true });
  return folder;
}

function ndkClang(): string {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const versions = sdk ? NodePath.join(sdk, "ndk") : undefined;
  const ndk =
    process.env.ANDROID_NDK_HOME ??
    (versions && NodeFS.existsSync(versions)
      ? NodeFS.readdirSync(versions)
          .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
          .map((version) => NodePath.join(versions, version))
          .at(-1)
      : undefined);
  if (!ndk)
    throw new Error("No Android NDK: set ANDROID_NDK_HOME, or ANDROID_HOME with an ndk folder.");
  const host = { win32: "windows-x86_64", darwin: "darwin-x86_64" }[process.platform as string];
  return NodePath.join(ndk, "toolchains/llvm/prebuilt", host ?? "linux-x86_64", "bin/clang");
}

function android(): void {
  const clang = ndkClang();
  const libraries = emptyFolder("jniLibs");
  for (const [abi, target] of [
    ["arm64-v8a", "aarch64-linux-android28"],
    ["armeabi-v7a", "armv7a-linux-androideabi28"],
    ["x86_64", "x86_64-linux-android28"],
  ] as const) {
    NodeFS.mkdirSync(NodePath.join(libraries, abi));
    const library = NodePath.join(libraries, abi, "libthreaddesk_highlights.so");
    run(clang, [
      `--target=${target}`,
      ...flags,
      "-fvisibility=hidden",
      "-shared",
      "-s",
      "-Wl,-z,max-page-size=16384",
      "-Wl,-z,common-page-size=16384",
      "-Wl,-soname,libthreaddesk_highlights.so",
      ...sources,
      NodePath.join(native, "android/jni.c"),
      "-o",
      library,
    ]);
    console.log(`${library}: ${NodeFS.statSync(library).size} bytes`);
  }
}

export function buildAppleHighlights(
  target: "ios" | "apple",
  work: string,
  execute: typeof run,
): string {
  // The module map in a folder of its own name: two libraries with one at the top would collide.
  const headers = NodePath.join(work, "headers");
  NodeFS.mkdirSync(NodePath.join(headers, "HighlightsC"), { recursive: true });
  for (const header of [
    NodePath.join(source, "cpp/t3_highlights.h"),
    NodePath.join(native, "apple/module.modulemap"),
  ]) {
    NodeFS.copyFileSync(header, NodePath.join(headers, "HighlightsC", NodePath.basename(header)));
  }

  const parts: [string, string, string[]][] = [
    ["iphoneos", "-miphoneos-version-min=15.0", ["arm64"]],
    ["iphonesimulator", "-mios-simulator-version-min=15.0", ["arm64", "x86_64"]],
  ];
  if (target === "apple") parts.push(["macosx", "-mmacosx-version-min=14.0", ["arm64", "x86_64"]]);
  const libraries = parts.flatMap(([sdk, version, architectures]) => {
    const folder = NodePath.join(work, sdk);
    NodeFS.mkdirSync(folder);
    const sysroot = execute("xcrun", ["--sdk", sdk, "--show-sdk-path"]);
    const objects = sources.map((file) => {
      const object = NodePath.join(folder, `${NodePath.basename(file, ".c")}.o`);
      execute("xcrun", [
        "--sdk",
        sdk,
        "clang",
        ...architectures.flatMap((architecture) => ["-arch", architecture]),
        "-isysroot",
        sysroot,
        version,
        ...flags,
        "-c",
        file,
        "-o",
        object,
      ]);
      return object;
    });
    const library = NodePath.join(folder, "libHighlightsC.a");
    execute("xcrun", ["libtool", "-static", "-o", library, ...objects]);
    return ["-library", library, "-headers", headers];
  });
  const framework = NodePath.join(work, "HighlightsC.xcframework");
  execute("xcodebuild", ["-create-xcframework", ...libraries, "-output", framework]);
  return framework;
}

function apple(target: "ios" | "apple"): void {
  const built = buildAppleHighlights(target, emptyFolder(target), run);
  const framework = NodePath.join(output, "HighlightsC.xcframework");
  NodeFS.rmSync(framework, { recursive: true, force: true });
  NodeFS.renameSync(built, framework);
  console.log(framework);
}

if (import.meta.main) {
  const target = process.argv[2];
  if (target === "android") android();
  else if (target === "ios" || target === "apple") apple(target);
  else throw new Error("Usage: node scripts/build-highlights.mts android|ios|apple");
}
