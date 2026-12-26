import { expect, it } from "vite-plus/test";

import { pageHold } from "./page-hold";

it("asks for a page with unsaved input, whatever its options say", () => {
  for (const ios of [true, false]) {
    expect(pageHold({}, true, ios)).toBe("asks");
    expect(pageHold({ gestureEnabled: false }, true, ios)).toBe("asks");
  }
});

it("keeps a page without a gesture, but the Android back closes a full-screen one", () => {
  expect(pageHold({}, false, true)).toBe("free");
  expect(pageHold({ gestureEnabled: false }, false, true)).toBe("stays");
  expect(pageHold({ gestureEnabled: false }, false, false)).toBe("free");
  expect(pageHold({ gestureEnabled: false, presentation: "formSheet" }, false, false)).toBe(
    "stays",
  );
});
