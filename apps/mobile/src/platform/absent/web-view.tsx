import type { ViewProps } from "@bake-native/react";
import type { Ref } from "react";

import type { NativeSyntheticEvent } from "../react-native-gaps";
import { AbsentPart } from "./AbsentPart";

export type WebViewMessageEvent = NativeSyntheticEvent<{ readonly data: string }>;
export type WebViewProgressEvent = NativeSyntheticEvent<{ readonly progress: number }>;
export interface WebView {
  injectJavaScript(script: string): void;
  postMessage(message: string): void;
  reload(): void;
  stopLoading(): void;
  goBack(): void;
  goForward(): void;
  requestFocus(): void;
}
/** Pages inside the app are not in this version. */
export function WebView(
  _props: ViewProps & { readonly ref?: Ref<WebView>; readonly [prop: string]: any },
) {
  return <AbsentPart name="Web page" />;
}
