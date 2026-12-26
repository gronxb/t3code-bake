import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../../platform/host-platform", async (original) => ({
  ...(await original<object>()),
  Platform: { OS: "android" },
}));
vi.mock("../../platform/views", () => ({
  Pressable: "div",
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children, selectable }: { children: ReactNode; selectable?: boolean }) => (
    <span data-selectable={selectable}>{children}</span>
  ),
}));
vi.mock("../../platform/list", () => ({ LegendList: () => <i data-list /> }));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: "div" }));
vi.mock("../../native/native-layout-metrics", () => ({ useNativeColumnLayoutMetrics: () => null }));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../components/ui/LoadingStrip", () => ({ LoadingStrip: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: "span" }));
vi.mock("../diffs/nativeReviewDiffSurface", () => ({ resolveNativeReviewDiffView: () => null }));
vi.mock("../review/nativeReviewDiffAdapter", () => ({ createNativeReviewDiffTheme: () => ({}) }));
vi.mock("../review/reviewDiffRendering", () => ({ renderVisibleWhitespace: (t: string) => t }));
vi.mock("../settings/appearance/useAppearanceCodeSurface", () => ({
  useAppearanceCodeSurface: () => ({
    codeSurface: { fontSize: 12, rowHeight: 18 },
    codeWordBreak: true,
    monoFontFamily: "mono",
  }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({}),
}));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("./sourceHighlightingState", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const AsyncResult = await import("effect/reactivity/AsyncResult");
  const waiting = Atom.make(AsyncResult.initial());
  return { sourceHighlightAtom: () => waiting };
});
vi.mock("gt-react", () => ({ useGT: () => (text: TemplateStringsArray) => text.join("") }));

import { SourceFileSurface } from "./SourceFileSurface";

it("shows the whole file as one text to select in the Material look, where web pages are absent", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const contents = "const a = 1;\n\n  return a;\n";
  act(() => root.render(<SourceFileSurface contents={contents} path="a.ts" selectable />));
  expect(container.textContent).toBe(contents);
  expect(container.querySelectorAll('[data-selectable="true"]')).toHaveLength(1);
  act(() => root.unmount());
});
