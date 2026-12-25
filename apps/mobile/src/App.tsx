import "../global.css";
import { Dynamic } from "./platform/Dynamic";
import { View } from "./platform/views";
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
  useEffect(() => {
    if (Loaded !== null) return;
    let active = true;
    void startAppLoad().then((app) => {
      if (active) setLoaded(() => app);
    });
    return () => {
      active = false;
    };
  }, [Loaded]);
  return Loaded === null ? <View className="flex-1 bg-screen" /> : <Dynamic as={Loaded} />;
}
