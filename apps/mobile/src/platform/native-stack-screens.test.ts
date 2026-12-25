import { describe, expect, it } from "vite-plus/test";

import { screenEntry } from "./native-stack-screens";

describe("screenEntry", () => {
  it("keeps the platform's own movement for an ordinary screen", () => {
    expect(screenEntry("a", { animationDuration: 200 })).toEqual({ key: "a", template: "default" });
  });

  it("brings a presented screen in from below unless it names a movement", () => {
    expect(screenEntry("a", { presentation: "formSheet" }).template).toBe("slideFromBottom");
    expect(screenEntry("a", { presentation: "modal", animation: "none" }).template).toBe("none");
  });

  it("passes the duration to a movement that takes one", () => {
    expect(screenEntry("a", { animation: "fade", animationDuration: 200 })).toEqual({
      key: "a",
      template: "fade",
      context: { duration: 200 },
    });
  });
});
