// The launch order matters. Languages load before anything that formats a text, and errors are
// recorded while the rest of the app loads.
import "./i18n/intl-polyfills";
import "./features/files/text-decoder-polyfill";
import "./i18n/initializeI18n";
import "./features/observability/observe";
import "../global.css";
// Starts storage and the connections before the screens' code runs.
import { waitForEarlyStartup } from "./startup";
import { useEffect, useState, type ComponentType } from "react";

let loadedApp: ComponentType | null = null;
let loading: Promise<ComponentType> | null = null;

function startAppLoad(): Promise<ComponentType> {
  loading ??= waitForEarlyStartup()
    .then(() => import("./MainApp"))
    .then((module) => (loadedApp = module.default));
  return loading;
}

void startAppLoad();

export default function App() {
  const [Loaded, setLoaded] = useState<ComponentType | null>(() => loadedApp);
  useEffect(() => {
    if (Loaded !== null) return;
    let active = true;
    void startAppLoad().then((resolved) => {
      if (active) setLoaded(() => resolved);
    });
    return () => {
      active = false;
    };
  }, [Loaded]);
  return Loaded === null ? null : <Loaded />;
}
