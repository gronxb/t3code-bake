// What runs before the app's screens. The order matters: languages load before anything that
// formats a text, and errors are recorded while the rest of the app loads.
import "./i18n/intl-polyfills";
import "./features/files/text-decoder-polyfill";
import "./i18n/initializeI18n";
import "./features/observability/observe";
// Starts storage and the connections before the screens' code runs.
import { waitForEarlyStartup } from "./startup";
import type { ComponentType } from "react";

export async function loadMainApp(): Promise<ComponentType> {
  await waitForEarlyStartup();
  return (await import("./MainApp")).default;
}
