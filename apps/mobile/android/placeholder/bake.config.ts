import { defineConfig } from "bake-native";

// One line of text, so that the Android shell can be built and started without the app.
export default defineConfig({
  renderer: "react",
  targets: ["android"],
  app: { name: "B3Code", appId: "dev.bakenative.threaddesk" },
});
