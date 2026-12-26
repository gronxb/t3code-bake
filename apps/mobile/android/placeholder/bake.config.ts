import { defineConfig } from "bake-native";

// One line of text, so that the Android shell can be built and started without the app.
export default defineConfig({
  renderer: "react",
  targets: ["android"],
  app: { name: "T3 Code by Bake Native", appId: "dev.bakenative.threaddesk" },
});
