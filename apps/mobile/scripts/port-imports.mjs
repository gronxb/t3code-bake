// Moves the imports of this app from React Native and Expo to BakeNative. Safe to run again, also
// after a merge from upstream: it changes only imports that still name an old package.
//   node scripts/port-imports.mjs [--check]
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const app = NodePath.resolve(import.meta.dirname, "..");
const src = NodePath.join(app, "src");
const check = process.argv.includes("--check");

/**
 * Names of `react-native` that a module of this app answers. The others come from BakeNative's
 * React package.
 */
const FROM_HERE = {
  "react-native-gaps": [
    "AccessibilityActionEvent",
    "AccessibilityActionInfo",
    "AccessibilityInfo",
    "AccessibilityProps",
    "ColorValue",
    "GestureResponderEvent",
    "I18nManager",
    "ImageSourcePropType",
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
    "useAnimatedValue",
  ],
  "host-platform": ["Platform"],
  share: ["Share"],
  views: [
    "Modal",
    "ModalProps",
    "Pressable",
    "PressableProps",
    "ScrollView",
    "ScrollViewProps",
    "Text",
    "TextInput",
    "TextInputProps",
    "TextProps",
    "View",
    "ViewProps",
  ],
};
const HOME_OF = new Map(
  Object.entries(FROM_HERE).flatMap(([home, names]) => names.map((name) => [name, home])),
);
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
  "@clerk/expo": "absent/clerk",
  "@clerk/expo/native-components": "absent/clerk",
  "@clerk/expo/resource-cache": "absent/clerk",
  "@clerk/expo/token-cache": "absent/clerk",
  "@expo/ui/community/datetime-picker": "date-time-picker",
  "@expo/ui/community/masked-view": "masked-view",
  "@expo/ui/jetpack-compose": "compose",
  "@expo/ui/jetpack-compose/modifiers": "compose-modifiers",
  "@legendapp/list/keyboard": "list",
  "@legendapp/list/react-native": "list",
  "@legendapp/list/reanimated": "list",
  "@react-native-menu/menu": "menu",
  "@react-navigation/elements": "native-stack",
  "@react-navigation/native-stack": "native-stack",
  expo: "native-modules",
  "expo/fetch": "fetch",
  "expo-application": "application",
  "expo-audio": "absent/audio",
  "expo-blur": "blur",
  "expo-camera": "absent/camera",
  "expo-clipboard": "clipboard",
  "expo-constants": "constants",
  "expo-crypto": "crypto",
  "expo-device": "device",
  "expo-document-picker": "absent/pickers",
  "expo-file-system": "file-system",
  "expo-glass-effect": "glass-effect",
  "expo-haptics": "haptics",
  "expo-image": "image",
  "expo-image-manipulator": "absent/pickers",
  "expo-image-picker": "absent/pickers",
  "expo-keep-awake": "keep-awake",
  "expo-linking": "linking",
  "expo-network": "network",
  "expo-notifications": "absent/notifications",
  "expo-observe": "absent/observe",
  "expo-paste-input": "absent/paste-input",
  "expo-quick-actions": "absent/quick-actions",
  "expo-secure-store": "secure-store",
  "expo-sensors": "absent/sensors",
  "expo-sharing": "absent/sharing",
  "expo-speech": "absent/speech",
  "expo-splash-screen": "splash-screen",
  "expo-sqlite": "sqlite",
  "expo-store-review": "absent/store-review",
  "expo-symbols": "symbols",
  "expo-updates": "absent/updates",
  "expo-video": "absent/video",
  "expo-widgets": "absent/widgets",
  "react-native-enriched-markdown": "markdown",
  "react-native-gesture-handler": "gestures",
  "react-native-gesture-handler/ReanimatedSwipeable": "swipeable",
  "react-native-image-viewing": "absent/image-viewing",
  "react-native-keyboard-controller": "keyboard",
  "react-native-nitro-modules": "absent/nitro",
  "react-native-pdf-jsi": "absent/pdf",
  "react-native-reanimated": "reanimated",
  "react-native-safe-area-context": "safe-area",
  "react-native-screens": "screens",
  "react-native-svg": "svg",
  "react-native-svg/css": "svg-css",
  "react-native-webview": "absent/web-view",
  "react-native-webview/lib/WebViewTypes": "absent/web-view",
  "react-native-worklets": "worklets",
  uniwind: "uniwind",
};

const own = (file, name) => {
  const to = NodePath.relative(
    NodePath.dirname(file),
    NodePath.join(src, "platform", name),
  ).replaceAll("\\", "/");
  return to.startsWith(".") ? to : `./${to}`;
};

const nameOf = (entry) => entry.replace(/^type\s+/, "").replace(/\s+as\s+.*$/, "");

/** One import per module that answers some of the names; `homeOf` gives none for the main one. */
function split(typeOnly, clause, main, homeOf) {
  const braces = clause.match(/\{([\s\S]*)\}/);
  const lead = clause.replace(/,?\s*\{[\s\S]*\}/, "").trim();
  const entries = braces
    ? braces[1]
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];
  const homes = new Map(lead ? [[main, []]] : []);
  for (const entry of entries) {
    const home = homeOf(nameOf(entry)) ?? main;
    homes.set(home, [...(homes.get(home) ?? []), entry]);
  }
  return [...homes]
    .map(([home, names]) => {
      const parts = [
        home === main ? lead : "",
        names.length > 0 ? `{ ${names.join(", ")} }` : "",
      ].filter(Boolean);
      return `import ${typeOnly}${parts.join(", ")} from "${home}";`;
    })
    .join("\n");
}

function port(file, text) {
  const here = (name) => (HOME_OF.has(name) ? own(file, HOME_OF.get(name)) : undefined);
  const moved = (from) => (Object.hasOwn(MODULES, from) ? own(file, MODULES[from]) : undefined);
  const icons = own(file, "tabler-icons.generated");
  return (
    text
      .replace(
        /^import\s+(type\s+)?([^'"`;]*?)\s+from\s*"([^"]+)";/gm,
        (whole, type = "", clause, from) => {
          if (from === "react-native") return split(type, clause, "@bake-native/react", here);
          if (from === "@bake-native/react") {
            const next = split(type, clause, from, here);
            return next.includes("\n") || !next.includes(`"${from}"`) ? next : whole;
          }
          if (from === "@react-navigation/native")
            return split(type, clause, "@react-navigation/core", (name) =>
              NAVIGATION.has(name) ? own(file, "navigation") : undefined,
            );
          if (from === "gt-react-native") return `import ${type}${clause} from "gt-react";`;
          if (from === "@tabler/icons-react-native/types")
            return `import ${type}${clause} from "${own(file, "icon")}";`;
          if (from.startsWith("@tabler/icons-react-native/"))
            return `import { ${clause} } from "${icons}";`;
          return moved(from) ? `import ${type}${clause} from "${moved(from)}";` : whole;
        },
      )
      .replace(
        /^export\s+(type\s+)?(\{[^}]*\}|\*)\s+from\s*"([^"]+)";/gm,
        (whole, type = "", clause, from) => {
          if (from === "react-native")
            return `export ${type}${clause} from "${own(file, "react-native-gaps")}";`;
          return moved(from) ? `export ${type}${clause} from "${moved(from)}";` : whole;
        },
      )
      // `import("x")`, as a value or as a type.
      .replace(/\bimport\(\s*"([^"]+)"\s*\)/g, (whole, from) => {
        if (from === "react-native") return `import("${own(file, "react-native-gaps")}")`;
        return moved(from) ? `import("${moved(from)}")` : whole;
      })
  );
}

let changed = 0;
for (const entry of NodeFS.readdirSync(src, { recursive: true, withFileTypes: true })) {
  const file = NodePath.join(entry.parentPath, entry.name);
  if (!entry.isFile() || !/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
  if (file.startsWith(NodePath.join(src, "platform") + NodePath.sep)) continue;
  const before = NodeFS.readFileSync(file, "utf8");
  const after = port(file, before);
  if (after === before) continue;
  changed += 1;
  if (!check) NodeFS.writeFileSync(file, after);
}
console.log(`${changed} files ${check ? "still name an old package" : "changed"}`);
if (check && changed > 0) process.exitCode = 1;
