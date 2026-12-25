import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { useLeaveGuard } from "./page-leave.web";

function Guard(props: { active: boolean }) {
  useLeaveGuard(props.active);
  return null;
}

it("makes the browser ask before it leaves, only while input is unsaved", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  act(() => root.render(<Guard active={false} />));
  expect(leaves()).toBe(true);
  act(() => root.render(<Guard active />));
  expect(leaves()).toBe(false);
  act(() => root.render(<Guard active={false} />));
  expect(leaves()).toBe(true);
});
