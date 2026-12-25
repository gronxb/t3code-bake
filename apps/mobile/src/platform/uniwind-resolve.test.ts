import { describe, expect, it } from "vite-plus/test";

import { colorWithAlpha, resolveClassNames } from "./uniwind-resolve";

const variables = {
  "--color-primary": "#1b4ed8",
  "--color-border-subtle": "rgba(228, 228, 231, 0.7)",
};

describe("resolveClassNames", () => {
  it("reads the theme color that each kind of class names", () => {
    expect(resolveClassNames("bg-primary text-primary accent-border-subtle", variables)).toEqual({
      backgroundColor: "#1b4ed8",
      color: "#1b4ed8",
      accentColor: "rgba(228, 228, 231, 0.7)",
    });
  });

  it("applies the opacity after the slash", () => {
    expect(resolveClassNames("bg-primary/32", variables)).toEqual({
      backgroundColor: "rgba(27, 78, 216, 0.32)",
    });
  });

  it("leaves out classes that name no theme color", () => {
    expect(resolveClassNames("text-sm bg-missing flex-1", variables)).toEqual({});
  });
});

describe("colorWithAlpha", () => {
  it("multiplies with the color's own alpha", () => {
    expect(colorWithAlpha("rgba(0, 0, 0, 0.5)", 0.5)).toBe("rgba(0, 0, 0, 0.25)");
    expect(colorWithAlpha("#fff", 0)).toBe("rgba(255, 255, 255, 0)");
  });
});
