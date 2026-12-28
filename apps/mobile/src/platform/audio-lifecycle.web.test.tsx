import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { useReleasingSharedObjectWithLifecycle } from "./native-modules";

it("releases only the replaced and removed players through the provided session cleanup", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const released: string[] = [];
  const direct = vi.fn();
  function Owner({ uri }: { uri: string }) {
    useReleasingSharedObjectWithLifecycle(
      {
        factory: () => ({ uri, release: direct }),
        release: (player) => released.push(player.uri),
      },
      [uri],
    );
    return null;
  }
  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <Owner uri="first" />
        </StrictMode>,
      ),
    );
    expect(released).toEqual([]);
    await act(async () =>
      root.render(
        <StrictMode>
          <Owner uri="second" />
        </StrictMode>,
      ),
    );
    expect(released).toEqual(["first"]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(released).toEqual(["first", "second"]);
  expect(direct).not.toHaveBeenCalled();
});
