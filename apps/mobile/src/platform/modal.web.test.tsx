import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { Modal, UntilClosed } from "./modal";
import { View } from "./views";

const later = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const content = () =>
  document.querySelector<HTMLElement>('[data-testid="content"], [id="content"]');

it("keeps a closing modal until its motion is over, and tells of it once it is gone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onShow = vi.fn();
  let close = () => {};
  function Page() {
    const [visible, setVisible] = useState(true);
    close = () => setVisible(false);
    return (
      <Modal visible={visible} transparent animationType="fade" onShow={onShow}>
        <View testID="content" />
      </Modal>
    );
  }
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(root).render(<Page />));
  expect(onShow).toHaveBeenCalledTimes(1);
  const moving = content()!.parentElement!;
  await later(60);
  expect(Number(moving.style.opacity)).toBeLessThan(1);
  await later(300);
  expect(Number(moving.style.opacity)).toBe(1);

  await act(async () => close());
  await later(60);
  expect(content()).not.toBeNull();
  await later(300);
  expect(content()).toBeNull();
  expect(onShow).toHaveBeenCalledTimes(1);
});

it("moves a modal away whose component is gone, and waits for nothing else", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let show = (_what: "modal" | "atOnce" | "plain" | null) => {};
  function Page() {
    const [what, setWhat] = useState<"modal" | "atOnce" | "plain" | null>("modal");
    show = setWhat;
    return (
      <UntilClosed>
        {what === null ? null : what === "plain" ? (
          <View testID="content" />
        ) : (
          <Modal transparent animationType="slide" closesAtOnce={what === "atOnce"}>
            <View testID="content" />
          </Modal>
        )}
      </UntilClosed>
    );
  }
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(root).render(<Page />));
  await later(300);
  await act(async () => show(null));
  await later(60);
  expect(content()).not.toBeNull();
  await later(300);
  expect(content()).toBeNull();

  // Opened again on its way out, it comes back.
  await act(async () => show("modal"));
  await later(300);
  await act(async () => show(null));
  await later(60);
  await act(async () => show("modal"));
  await later(400);
  expect(content()).not.toBeNull();
  await act(async () => show(null));
  await later(400);

  for (const other of ["atOnce", "plain"] as const) {
    await act(async () => show(other));
    expect(content()).not.toBeNull();
    await act(async () => show(null));
    expect(content()).toBeNull();
  }
});
