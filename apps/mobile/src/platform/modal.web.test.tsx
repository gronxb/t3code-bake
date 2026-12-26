import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { Modal } from "./modal";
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
