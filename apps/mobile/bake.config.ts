import { defineConfig } from "bake-native";

import {
  absentScripts,
  assetRequires,
  compiler,
  developmentFlag,
  nativeGtReact,
  licenses,
  materialFiles,
  platformVariants,
  vectorDrawables,
} from "./scripts/bake-plugins.ts";
import { workspaceNotices } from "./scripts/workspace-notices.ts";
import { iosInfoPlist } from "./scripts/ios-info-plist.ts";

export default defineConfig({
  renderer: "react",
  prefetch: false,
  // The page begins at the top of the window, as in the original; its headers keep the safe area free.
  viewportFit: "cover",
  app: {
    name: "B3Code",
    appId: "dev.bakenative.threaddesk",
    icon: "./assets/brand/icon.png",
    splash: {
      image: "./assets/brand/splash.png",
      backgroundColor: "#ffffff",
      dark: { image: "./assets/brand/splash-dark.png", backgroundColor: "#0a0a0a" },
    },
    ios: { splash: { dark: { backgroundColor: "#000000" } } },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/brand/icon-foreground.png",
        backgroundColor: "#f7a531",
      },
    },
    // The desktop takes no PNG: each system has its own icon file.
    mac: { icon: "./assets/brand/icon.icns" },
    windows: { icon: "./assets/brand/icon.ico" },
  },
  targets: [
    "web",
    { target: "ios", infoPlist: iosInfoPlist(process.argv) },
    {
      target: "android",
      // Without the first one, no server connects: the connection listens to the network.
      usesPermissions: ["android.permission.ACCESS_NETWORK_STATE", "android.permission.VIBRATE"],
    },
    "mac",
    "windows",
  ],
  // Upstream declares it too. This version only chooses photos and files, which needs none. Engine gap
  // (#1170): the build asks for it as soon as an app has the module of the system's pickers.
  permissions: {
    camera:
      "Allow B3Code to use your camera to scan pairing QR codes and capture photos and videos to attach.",
  },
  fonts: [
    { family: "DMSans-Regular", src: "./assets/fonts/DMSans-Regular.ttf", weight: 400 },
    { family: "DMSans-Medium", src: "./assets/fonts/DMSans-Medium.ttf", weight: 500 },
    { family: "DMSans-Bold", src: "./assets/fonts/DMSans-Bold.ttf", weight: 700 },
    { family: "MesloLGS-NF-Regular", src: "./assets/fonts/MesloLGS-NF-Regular.ttf", weight: 400 },
    { family: "MesloLGS-NF-Regular", src: "./assets/fonts/MesloLGS-NF-Bold.ttf", weight: 700 },
  ],
  // What the build cannot find a licence text for: the workspace itself, a package without its file, fonts.
  notices: [
    {
      name: "T3 Code",
      license: "MIT",
      file: "../../LICENSE",
      url: "https://github.com/pingdotgg/t3code",
    },
    {
      name: "remark-math",
      license: "MIT",
      file: "./assets/licenses/remark-math.txt",
      version: "6.0.0",
    },
    ...workspaceNotices(import.meta.dirname),
    { name: "DM Sans", license: "OFL-1.1", file: "./assets/fonts/DMSans-OFL.txt" },
    {
      name: "MesloLGS NF",
      license: "Apache-2.0",
      file: "./assets/licenses/meslo-lgs-nf.txt",
    },
    {
      name: "AndroidX Compose Material 3 (shapes of the loading indicator)",
      license: "Apache-2.0",
      file: "./assets/licenses/androidx-material3.txt",
      url: "https://android.googlesource.com/platform/frameworks/support",
    },
    {
      name: "react-native-enriched-markdown (glyphs of the code block)",
      license: "MIT",
      file: "./assets/licenses/react-native-enriched-markdown.txt",
      url: "https://github.com/software-mansion/react-native-enriched-markdown",
    },
    {
      name: "Octicons (icons of the alerts in Markdown)",
      license: "MIT",
      file: "./assets/licenses/octicons.txt",
      url: "https://github.com/primer/octicons",
    },
  ],
  vite: {
    plugins: [
      materialFiles,
      assetRequires,
      licenses,
      absentScripts,
      developmentFlag,
      compiler,
      nativeGtReact,
      platformVariants,
      vectorDrawables,
    ],
  },
});
