import { defineConfig } from "bake-native";

<<<<<<< HEAD
import { assetRequires, compiler, developmentFlag, materialFiles, platformVariants, vectorDrawables } from "./scripts/bake-plugins.ts";
=======
import {
  assetRequires,
  entitiesWithoutDom,
  materialFiles,
  platformVariants,
  vectorDrawables,
} from "./scripts/bake-plugins.ts";
>>>>>>> a329bef2

export default defineConfig({
  renderer: "react",
  // The first render reads the saved settings and connections.
  bake: false,
  prefetch: false,
  app: { name: "Thread Desk", appId: "dev.bakenative.threaddesk" },
  targets: ["web", "ios", "android", "mac", "windows"],
  fonts: [
    { family: "DMSans-Regular", src: "./assets/fonts/DMSans-Regular.ttf", weight: 400 },
    { family: "DMSans-Medium", src: "./assets/fonts/DMSans-Medium.ttf", weight: 500 },
    { family: "DMSans-Bold", src: "./assets/fonts/DMSans-Bold.ttf", weight: 700 },
    { family: "MesloLGS-NF-Regular", src: "./assets/fonts/MesloLGS-NF-Regular.ttf", weight: 400 },
    { family: "MesloLGS-NF-Regular", src: "./assets/fonts/MesloLGS-NF-Bold.ttf", weight: 700 },
  ],
<<<<<<< HEAD
  vite: { plugins: [materialFiles, assetRequires, developmentFlag, compiler, platformVariants, vectorDrawables] },
=======
  vite: {
    plugins: [materialFiles, assetRequires, entitiesWithoutDom, platformVariants, vectorDrawables],
  },
>>>>>>> a329bef2
});
