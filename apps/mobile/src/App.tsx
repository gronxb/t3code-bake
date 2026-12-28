import "../global.css";
import { Pressable, Text, View } from "./platform/views";
import { useEffect, useState, type ComponentType } from "react";

let loadedApp: ComponentType | null = null;
let loading: Promise<ComponentType> | null = null;

function startAppLoad(): Promise<ComponentType> {
  loading ??= import("./launch")
    .then((launch) => launch.loadMainApp())
    .then((app) => (loadedApp = app));
  return loading;
}

/**
 * The build draws the first screen once while it builds, where there is no storage, language or
 * network. So the first screen is only the background, and everything that needs the device starts
 * right after it.
 */
export default function App() {
  const [Loaded, setLoaded] = useState<ComponentType | null>(() => loadedApp);
  const [failed, setFailed] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only a mounted host can start the dynamic import after the build-time first screen.
  useEffect(() => {
    if (Loaded !== null) return;
    let active = true;
    void startAppLoad().then(
      (app) => {
        if (active) setLoaded(() => app);
      },
      (error: unknown) => {
        if (!active) return;
        console.error("[launch] Could not load B3Code", error);
        setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [Loaded]);
  // The failed chunk can include translations and the app's error boundary.
  if (failed) {
    /* oxlint-disable t3code/no-untranslated-copy -- The translation provider is part of the module that failed to load. */
    return (
      <View className="first-screen flex-1 items-center justify-center">
        <Text className="launch-message" accessibilityRole="alert">
          B3Code could not start.
        </Text>
        {import.meta.env.BAKE_TARGET === "web" ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => globalThis.location.reload()}
            className="px-5 py-4"
          >
            <Text className="launch-message underline">Reload B3Code</Text>
          </Pressable>
        ) : (
          <Text className="launch-message">Close the app and open it again.</Text>
        )}
      </View>
    );
  }
  /* oxlint-enable t3code/no-untranslated-copy */
  return Loaded === null ? <View className="first-screen flex-1" /> : <Loaded />;
}
