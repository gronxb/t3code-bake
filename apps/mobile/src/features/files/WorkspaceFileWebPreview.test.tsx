/** @jsxImportSource react */
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

type ShouldStartLoad = (request: { url: string; isTopFrame?: boolean }) => boolean;

interface LoadHandlers {
  readonly onLoadStart: () => void;
  readonly onLoadProgress: (event: { nativeEvent: { progress: number; url: string } }) => void;
  readonly onLoadEnd: () => void;
}

const webView = vi.hoisted(() => ({
  shouldStartLoad: null as ShouldStartLoad | null,
  load: null as LoadHandlers | null,
}));
const platform = vi.hoisted(() => ({ OS: "android" }));
const openURL = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("../../platform/views", () => {
  const Slot = (props: { readonly children?: ReactNode }) => <div>{props.children}</div>;
  return { View: Slot, Text: Slot };
});
vi.mock("../../platform/host-platform", () => ({ Platform: platform }));
vi.mock("@bake-native/react", () => ({ Linking: { openURL } }));
vi.mock("../../platform/file-system", () => ({
  loadFileIndex: async () => {},
  File: vi.fn(),
}));
vi.mock("../../platform/absent/web-view", () => ({
  WebView: (props: LoadHandlers & { readonly onShouldStartLoadWithRequest: ShouldStartLoad }) => {
    webView.shouldStartLoad = props.onShouldStartLoadWithRequest;
    webView.load = props;
    return null;
  },
}));
vi.mock("../../platform/safe-area", () => ({
  SafeAreaView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/LoadingStrip", () => ({ LoadingStrip: () => null }));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("../../components/PdfPreview", () => ({
  PdfPreview: ({ uri }: { uri: string }) => <span>{uri}</span>,
}));
vi.mock("../../components/ui/useBarInset", () => ({ useContentTopInset: () => 0 }));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../lib/attachmentDownload", () => ({ downloadAttachmentForPreview: vi.fn() }));
vi.mock("./FilePreviewFeedback", () => ({ FilePreviewLoading: () => null }));

import { WorkspaceFileWebPreview } from "./WorkspaceFileWebPreview";

it("hands top-frame links to other sites to the system browser", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
  const documentUri = "http://192.168.1.20:3773/api/assets/abc/report.html?token=t";
  act(() => root.render(<WorkspaceFileWebPreview uri={documentUri} />));
  const shouldStartLoad = webView.shouldStartLoad!;

  expect(shouldStartLoad({ url: "https://example.com/", isTopFrame: true })).toBe(false);
  await act(async () => {});
  expect(openURL).toHaveBeenCalledWith("https://example.com/");

  openURL.mockClear();
  const sameServer = "http://192.168.1.20:3773/api/assets/abc/other.html?token=t";
  expect(shouldStartLoad({ url: sameServer, isTopFrame: true })).toBe(true);
  expect(shouldStartLoad({ url: `${documentUri}#bottom`, isTopFrame: true })).toBe(true);
  expect(openURL).not.toHaveBeenCalled();
});

it("reports a page that iOS cut while it loaded, but no page that finished", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  platform.OS = "ios";
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => {
    act(() => root.unmount());
    platform.OS = "android";
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const url = "http://192.168.1.20:3773/api/assets/abc/report.html?token=t";
  const onLoadError = vi.fn();
  act(() => root.render(<WorkspaceFileWebPreview uri={url} onLoadError={onLoadError} />));
  const progress = (value: number) =>
    webView.load!.onLoadProgress({ nativeEvent: { progress: value, url } });

  act(() => {
    webView.load!.onLoadStart();
    progress(0.5);
    progress(1);
    webView.load!.onLoadEnd();
  });
  // A frame that the finished page adds later.
  act(() => progress(1));
  act(() => vi.advanceTimersByTime(5_000));
  expect(onLoadError).not.toHaveBeenCalled();

  act(() => {
    webView.load!.onLoadStart();
    // The page changes its own address while it loads.
    webView.load!.onLoadEnd();
    progress(1);
  });
  act(() => vi.advanceTimersByTime(5_000));
  expect(onLoadError).toHaveBeenCalledTimes(1);
});

it("opens a local iOS PDF at its page without reading it as HTML", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  platform.OS = "ios";
  const container = document.createElement("div");
  const root = createRoot(container);
  const { File } = await import("../../platform/file-system");
  vi.mocked(File).mockClear();
  const uri = "file:///cache/report.PDF#page=8";
  try {
    await act(async () => root.render(<WorkspaceFileWebPreview uri={uri} />));
    expect(File).not.toHaveBeenCalled();
    expect(container.textContent).toBe(uri);
  } finally {
    await act(async () => root.unmount());
    platform.OS = "android";
    vi.unstubAllGlobals();
  }
});
