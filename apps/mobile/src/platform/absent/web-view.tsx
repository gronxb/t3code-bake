import type { ViewProps } from "@bake-native/react";
import type { ReactNode, Ref } from "react";

import type { NativeSyntheticEvent } from "../react-native-gaps";
import { AbsentPart } from "./AbsentPart";

interface Page {
  readonly url: string;
  readonly loading: boolean;
}
export type WebViewMessageEvent = NativeSyntheticEvent<{ readonly data: string }>;
export type WebViewNavigationEvent = NativeSyntheticEvent<Page>;
export type WebViewProgressEvent = NativeSyntheticEvent<Page & { readonly progress: number }>;
export type WebViewErrorEvent = NativeSyntheticEvent<Page & { readonly description: string }>;
export type WebViewHttpErrorEvent = NativeSyntheticEvent<
  Page & { readonly statusCode: number; readonly description: string }
>;
export interface WebViewRequest {
  readonly url: string;
  /** Absent where the system does not tell. */
  readonly isTopFrame?: boolean;
}

export interface WebViewProps extends Omit<ViewProps, "ref" | "children"> {
  readonly ref?: Ref<WebView>;
  readonly source: { readonly uri: string } | { readonly html: string; readonly baseUrl?: string };
  readonly originWhitelist?: ReadonlyArray<string>;
  readonly onShouldStartLoadWithRequest?: (request: WebViewRequest) => boolean;
  readonly onOpenWindow?: (event: NativeSyntheticEvent<{ readonly targetUrl: string }>) => void;
  readonly onMessage?: (event: WebViewMessageEvent) => void;
  readonly onLoadStart?: (event: WebViewNavigationEvent) => void;
  readonly onLoadProgress?: (event: WebViewProgressEvent) => void;
  readonly onLoad?: (event: WebViewNavigationEvent) => void;
  readonly onLoadEnd?: (event: WebViewNavigationEvent | WebViewErrorEvent) => void;
  readonly onError?: (event: WebViewErrorEvent) => void;
  readonly onHttpError?: (event: WebViewHttpErrorEvent) => void;
  readonly onContentProcessDidTerminate?: () => void;
  readonly onRenderProcessGone?: () => void;
  readonly startInLoadingState?: boolean;
  readonly renderLoading?: () => ReactNode;
  readonly injectedJavaScript?: string;
  readonly javaScriptEnabled?: boolean;
  readonly domStorageEnabled?: boolean;
  readonly cacheEnabled?: boolean;
  readonly cacheMode?: string;
  readonly incognito?: boolean;
  readonly sharedCookiesEnabled?: boolean;
  readonly thirdPartyCookiesEnabled?: boolean;
  readonly allowFileAccess?: boolean;
  readonly allowUniversalAccessFromFileURLs?: boolean;
  readonly mixedContentMode?: "never" | "always" | "compatibility";
  readonly setSupportMultipleWindows?: boolean;
  readonly allowsBackForwardNavigationGestures?: boolean;
  readonly allowsFullscreenVideo?: boolean;
  readonly allowsInlineMediaPlayback?: boolean;
  readonly allowsPictureInPictureMediaPlayback?: boolean;
  readonly mediaPlaybackRequiresUserAction?: boolean;
  readonly keyboardDisplayRequiresUserAction?: boolean;
  readonly automaticallyAdjustContentInsets?: boolean;
  readonly contentInsetAdjustmentBehavior?: "automatic" | "never";
  readonly decelerationRate?: "normal" | "fast" | number;
  readonly scrollEnabled?: boolean;
  readonly nestedScrollEnabled?: boolean;
  readonly overScrollMode?: "always" | "never" | "content";
  readonly bounces?: boolean;
  readonly showsVerticalScrollIndicator?: boolean;
  readonly showsHorizontalScrollIndicator?: boolean;
  readonly textZoom?: number;
}
export interface WebView {
  injectJavaScript(script: string): void;
  postMessage(message: string): void;
  reload(): void;
  stopLoading(): void;
  goBack(): void;
  goForward(): void;
  requestFocus(): void;
}
/** For a place that has another way than a page: it takes that one while this is false. */
export const hasWebView: boolean = false;
/** Pages inside the app are not in this version. */
export function WebView(_props: WebViewProps) {
  return <AbsentPart name="Web page" />;
}
