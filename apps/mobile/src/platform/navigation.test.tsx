import { useTheme } from "@react-navigation/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import { DarkTheme, NavigationContainer } from "./navigation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("gives its theme to every page", async () => {
  let seen: unknown;
  function Page() {
    seen = useTheme();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <NavigationContainer theme={DarkTheme}>
        <Page />
      </NavigationContainer>,
    ),
  );
  expect(seen).toBe(DarkTheme);
  await act(async () => root.unmount());
});
