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
import { iosInfoPlist } from "./scripts/ios-info-plist.ts";

export default defineConfig({
  renderer: "react",
  prefetch: false,
  app: {
    name: "Thread Desk",
    appId: "dev.bakenative.threaddesk",
    icon: "./assets/brand/icon.png",
    // Engine gap (#1170): the original has a dark one too; the config takes one color and picture.
    splash: { image: "./assets/brand/splash.png", backgroundColor: "#ffffff" },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/brand/icon-foreground.png",
        backgroundColor: "#2a1910",
      },
    },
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
