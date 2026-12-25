import { Linking as Host } from "@bake-native/react";

import { Linking } from "../../native/linking/Linking.native";
import { APP_SCHEME } from "./constants";

let initialURL: Promise<string | null> | undefined;

export function getInitialURL(): Promise<string | null> {
  return (initialURL ??= Linking.getInitialURL());
}

/** A later getInitialURL() answers null: this launch's link is used. */
export function clearInitialURL(): void {
  initialURL = Promise.resolve(null);
}

/** The link of a pressed notification, which this version does not have. */
export const getLinkingURL = (): string | null => null;

export const openURL = (url: string) => Linking.openURL(url);
export const canOpenURL = (url: string) => Linking.canOpenURL(url);
export const openSettings = () => Linking.openSettings();

export const addEventListener = (type: "url", listener: (event: { url: string }) => void) =>
  Host.addEventListener(type, listener);

export function createURL(
  path: string,
  options: { queryParams?: Readonly<Record<string, string>> } = {},
): string {
  const query = new URLSearchParams(options.queryParams).toString();
  return `${APP_SCHEME}://${path.replace(/^\//, "")}${query ? `?${query}` : ""}`;
}
