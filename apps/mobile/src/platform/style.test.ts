import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@bake-native/react", () => ({ dir: () => "ltr", StyleSheet: { hairlineWidth: 1 } }));
import { hostColor, hostStyle, shadowStyle, StyleSheet, transformText } from "./style";

describe("hostStyle", () => {
  it("writes a list of steps as CSS", () => {
    expect(transformText([{ translateY: -4 }, { rotate: "45deg" }, { scaleX: 0.5 }])).toBe(
      "translateY(-4px) rotate(45deg) scaleX(0.5)",
    );
    expect(transformText([])).toBe("none");
    expect(transformText([{ translateX: { animated: true } }])).toBeNull();
  });

  it("puts names of the writing direction on a side", () => {
    expect(hostStyle({ paddingStart: 4, end: 2, borderStartEndRadius: 3, borderCurve: "x" })).toEqual({
      paddingLeft: 4,
      right: 2,
      borderTopRightRadius: 3,
    });
  });

  it("gives the same answer for the same object, and keeps lists", () => {
    const style = { color: "rgb(1 2 3 / 50%)" };
    expect(hostStyle(style)).toBe(hostStyle(style));
    expect(hostStyle([style, false])).toEqual([{ color: "rgba(1, 2, 3, 0.5)" }, undefined]);
  });

  it("takes the first shadow", () => {
    expect(shadowStyle("0px 2px 6px 2px rgba(0, 0, 0, 0.15), 0px 1px 2px 0px red")).toEqual({
      shadowOffset: { width: 0, height: 2 },
      shadowRadius: 6,
      shadowOpacity: 1,
      shadowColor: "rgba(0, 0, 0, 0.15)",
    });
  });

  it("leaves other colors alone", () => {
    expect(hostColor("#fff")).toBe("#fff");
    expect(hostColor("rgb(1, 2, 3)")).toBe("rgb(1, 2, 3)");
  });

  it("lets a later part of a style win", () => {
    expect(StyleSheet.flatten([{ top: 1 }, [null, { top: 2 }]])).toEqual({ top: 2 });
  });
});
