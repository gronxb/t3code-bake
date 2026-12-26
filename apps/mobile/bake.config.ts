import { defineConfig } from "bake-native";

import {
  absentScripts,
  assetRequires,
  compiler,
  developmentFlag,
  filesWithoutDom,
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
    name: "Thread Desk",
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
        backgroundColor: "#2a1910",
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
  ],
  vite: {
    plugins: [
      materialFiles,
      assetRequires,
      licenses,
      absentScripts,
      developmentFlag,
      compiler,
      filesWithoutDom,
      platformVariants,
      vectorDrawables,
    ],
  },
});
