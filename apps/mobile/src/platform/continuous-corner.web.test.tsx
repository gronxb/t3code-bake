import type { StyleProp, ViewStyle } from "@bake-native/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const styles = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./host-platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./host-platform")>()),
  target: "ios",
}));
vi.mock("@bake-native/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bake-native/react")>()),
  View: (props: { readonly testID: string; readonly style?: StyleProp<ViewStyle> }) => {
    styles.set(props.testID, props.style);
    return null;
  },
}));
const { View } = await import("./views");

it("asks UIKit for smooth corners where upstream's class does, and keeps the caller's style", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  act(() =>
    createRoot(document.createElement("div")).render(
      <>
        <View testID="smooth" className="rounded-xl border-continuous" style={{ opacity: 0.5 }} />
        <View testID="round" className="rounded-xl" />
      </>,
    ),
  );
  expect(styles.get("smooth")).toEqual([{ opacity: 0.5 }, { borderCurve: "continuous" }]);
  expect(styles.get("round")).toBeUndefined();
});
