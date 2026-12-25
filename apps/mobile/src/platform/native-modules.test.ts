import { expect, it } from "vite-plus/test";

import { requireNativeModule } from "./native-modules";

it("says that a missing method is not there, also behind an async function", async () => {
  const load = async () => requireNativeModule("T3NativeControls");
  await expect((await load()).signDpop()).rejects.toThrow(
    "T3NativeControls.signDpop is not in this version.",
  );
  expect(typeof (await load()).is24HourFormat()).toBe("boolean");
});
