import { expect, it } from "vite-plus/test";
import { resolveAndroidNavigationStyle } from "./androidNavigationStyle";

it("uses the device maker only for the default Android navigation style", () => {
  for (const maker of ["samsung", "Samsung", "SAMSUNG"]) {
    expect(resolveAndroidNavigationStyle(undefined, maker, false)).toBe("one-ui");
    expect(resolveAndroidNavigationStyle("material", maker, true)).toBe("material");
  }
  for (const maker of [null, "Google", "Samsung Display"]) {
    expect(resolveAndroidNavigationStyle(undefined, maker, false)).toBe("material");
    expect(resolveAndroidNavigationStyle(undefined, maker, true)).toBe("one-ui");
    expect(resolveAndroidNavigationStyle("one-ui", maker, false)).toBe("one-ui");
  }
});
