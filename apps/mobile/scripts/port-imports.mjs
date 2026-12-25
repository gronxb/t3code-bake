// Moves the imports of this app from React Native and Expo to BakeNative. Safe to run again, also
// after a merge from upstream: it changes only imports that still name an old package.
//   node scripts/port-imports.mjs [--check]
import * as fs from "node:fs";
import * as path from "node:path";

const app = path.resolve(import.meta.dirname, "..");
const src = path.join(app, "src");
const check = process.argv.includes("--check");

/** Names of `react-native` that BakeNative does not have. They live in src/platform/react-native-gaps.ts. */
const GAPS = new Set([
  "AccessibilityActionEvent",
  "AccessibilityActionInfo",
  "AccessibilityInfo",
  "AccessibilityProps",
  "ColorValue",
  "GestureResponderEvent",
  "I18nManager",
  "ImageSourcePropType",
  "ImageStyle",
  "Insets",
  "NativeScrollEvent",
  "NativeSyntheticEvent",
  "PlatformOSType",
  "RefreshControl",
  "RefreshControlProps",
  "ScrollViewInstance",
  "TextInputInstance",
  "TextInputSelectionChangeEvent",
  "TextLayoutEvent",
  "ToastAndroid",
  "ViewInstance",
  "processColor",
  "useAnimatedValue",
]);
/** What `@react-navigation/native` adds to `@react-navigation/core`, which knows no renderer. */
const NAVIGATION = new Set([
  "DarkTheme",
  "DefaultTheme",
  "Link",
  "NavigationContainer",
  "createStaticNavigation",
  "useLinkTo",
  "useScrollToTop",
]);
/** Packages that become one module of this app, over a BakeNative module or primitive. */
const MODULES = {
  "@expo/ui/community/masked-view": "masked-view",
  "@legendapp/list/keyboard": "list",
  "@legendapp/list/react-native": "list",
  "@legendapp/list/reanimated": "list",
  "@react-navigation/elements": "native-stack",
  "@react-navigation/native-stack": "native-stack",
  "expo-application": "application",
  "expo-blur": "blur",
  "expo-clipboard": "clipboard",
  "expo-constants": "constants",
  "expo-crypto": "crypto",
  "expo-device": "device",
  "expo-file-system": "file-system",
  "expo-glass-effect": "glass-effect",
  "expo-haptics": "haptics",
  "expo-image": "image",
  "expo-keep-awake": "keep-awake",
  "expo-linking": "linking",
  "expo-network": "network",
  "expo-secure-store": "secure-store",
  "expo-splash-screen": "splash-screen",
  "react-native-enriched-markdown": "markdown",
  "react-native-gesture-handler": "gestures",
  "react-native-keyboard-controller": "keyboard",
  "react-native-reanimated": "reanimated",
  "react-native-safe-area-context": "safe-area",
  "react-native-svg": "svg",
  "react-native-worklets": "worklets",
  uniwind: "uniwind",
};

const own = (file, name) => {
  const to = path.relative(path.dirname(file), path.join(src, "platform", name)).replaceAll("\\", "/");
  return to.startsWith(".") ? to : `./${to}`;
};

const nameOf = (entry) => entry.replace(/^type\s+/, "").replace(/\s+as\s+.*$/, "");

function split(typeOnly, clause, isOther, main, other) {
  const braces = clause.match(/\{([\s\S]*)\}/);
  const rest = clause.replace(/,?\s*\{[\s\S]*\}/, "").trim();
  const entries = braces ? braces[1].split(",").map((entry) => entry.trim()).filter(Boolean) : [];
  const line = (names, from, lead) => {
    const parts = [lead, names.length > 0 ? `{ ${names.join(", ")} }` : ""].filter(Boolean);
    return parts.length > 0 ? `import ${typeOnly}${parts.join(", ")} from "${from}";` : "";
  };
  return [
    line(entries.filter((entry) => !isOther(nameOf(entry))), main, rest),
    line(entries.filter((entry) => isOther(nameOf(entry))), other, ""),
  ]
    .filter(Boolean)
    .join("\n");
}

function port(file, text) {
  return text
    .replace(/^import\s+(type\s+)?([^'"`;]*?)\s+from\s*"([^"]+)";/gm, (whole, type = "", clause, from) => {
      if (from === "react-native")
        return split(type, clause, (name) => GAPS.has(name), "@bake-native/react", own(file, "react-native-gaps"));
      if (from === "@react-navigation/native")
        return split(type, clause, (name) => NAVIGATION.has(name), "@react-navigation/core", own(file, "navigation"));
      if (from === "gt-react-native") return `import ${type}${clause} from "gt-react";`;
      return Object.hasOwn(MODULES, from) ? `import ${type}${clause} from "${own(file, MODULES[from])}";` : whole;
    })
    .replace(/^export\s+(type\s+)?(\{[^}]*\}|\*)\s+from\s*"([^"]+)";/gm, (whole, type = "", clause, from) =>
      Object.hasOwn(MODULES, from) ? `export ${type}${clause} from "${own(file, MODULES[from])}";` : whole,
    );
}

let changed = 0;
for (const entry of fs.readdirSync(src, { recursive: true, withFileTypes: true })) {
  const file = path.join(entry.parentPath, entry.name);
  if (!entry.isFile() || !/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
  if (file.startsWith(path.join(src, "platform") + path.sep)) continue;
  const before = fs.readFileSync(file, "utf8");
  const after = port(file, before);
  if (after === before) continue;
  changed += 1;
  if (!check) fs.writeFileSync(file, after);
}
console.log(`${changed} files ${check ? "still name an old package" : "changed"}`);
if (check && changed > 0) process.exitCode = 1;
