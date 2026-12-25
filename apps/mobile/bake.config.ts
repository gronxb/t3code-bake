import { defineConfig } from "bake-native";

import {
  absentScripts,
  assetRequires,
  compiler,
  developmentFlag,
  entitiesWithoutDom,
  importOrder,
  licenses,
  materialFiles,
  platformVariants,
  vectorDrawables,
} from "./scripts/bake-plugins.ts";

export default defineConfig({
  renderer: "react",
  // The first render reads the saved settings and connections.
  bake: false,
  prefetch: false,
  app: {
    name: "Thread Desk",
    appId: "dev.bakenative.threaddesk",
    icon: "./assets/brand/icon.png",
    splash: { image: "./assets/brand/splash.png", backgroundColor: "#ffffff" },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/brand/icon-foreground.png",
        backgroundColor: "#2a1910",
      },
    },
  },
  targets: ["web", "ios", "android", "mac", "windows"],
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
      entitiesWithoutDom,
      importOrder,
      platformVariants,
      vectorDrawables,
    ],
  },
});
