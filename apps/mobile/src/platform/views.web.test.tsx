import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { GestureHandlerRootView } from "./gestures";
import { KeyboardAvoidingView, KeyboardStickyView } from "./keyboard";
import { SafeAreaView } from "./safe-area";
import { ScrollViewMarker } from "./screens";
import { Pressable, ScrollView, Text, TextInput, View } from "./views";

const render = (page: React.ReactNode) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = document.body.appendChild(document.createElement("div"));
  act(() => createRoot(root).render(page));
  return (name: string) =>
    root.querySelector<HTMLElement>(`[data-testid="${name}"], [id="${name}"]`)!;
};

it("gives `pointerEvents` to the host as a style, over the style of the caller", () => {
  const at = render(
    <>
      <View testID="view" pointerEvents="none" style={{ pointerEvents: "auto", opacity: 0.5 }} />
      <Text testID="text" pointerEvents="none" />
      <Pressable testID="press" pointerEvents="none" style={() => ({ opacity: 0.5 })} />
      <ScrollView testID="scroll" pointerEvents="none" style={{ opacity: 0.5 }} />
      <TextInput testID="field" pointerEvents="none" style={{ opacity: 0.5 }} />
      <View testID="open" pointerEvents="auto" />
    </>,
  );
  for (const name of ["view", "text", "press", "scroll", "field"])
    expect([name, at(name).style.pointerEvents]).toEqual([name, "none"]);
  for (const name of ["view", "press", "scroll", "field"])
    expect([name, at(name).style.opacity]).toEqual([name, "0.5"]);
  expect(at("open").style.pointerEvents).toBe("auto");
});

it("marks a view that only its children take presses for, and adds nothing without the prop", () => {
  const at = render(
    <>
      <View testID="through" pointerEvents="box-none" />
      <View testID="plain" />
    </>,
  );
  expect(at("through").classList.contains("box-none")).toBe(true);
  expect(at("through").style.pointerEvents).toBe("");
  expect(at("plain").style.pointerEvents).toBe("");
});

it("gives a press to the inner of two press views only, and through a disabled one", () => {
  const heard: string[] = [];
  const at = render(
    <Pressable onPress={() => heard.push("outer")}>
      <Pressable testID="inner" onPress={() => heard.push("inner")} />
      <Pressable testID="held" onLongPress={() => {}} onPress={() => heard.push("held")} />
      <Pressable testID="silent" />
      <Pressable testID="off" disabled onPress={() => heard.push("off")}>
        <View testID="off-content" />
      </Pressable>
      <View testID="plain" />
    </Pressable>,
  );
  const press = (name: string) => {
    heard.length = 0;
    act(() => at(name).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return [...heard];
  };
  expect(press("inner")).toEqual(["inner"]);
  expect(press("held")).toEqual(["held"]);
  expect(press("silent")).toEqual([]);
  expect(press("off-content")).toEqual(["outer"]);
  expect(press("plain")).toEqual(["outer"]);
});

it("gives every view around a page's content the start values of a box", () => {
  // Without them such a view grows with a list inside it, and the page scrolls in place of the list.
  const at = render(
    <>
      <ScrollViewMarker testID="marker" className="flex-1" />
      <GestureHandlerRootView testID="gestures" />
      <KeyboardAvoidingView testID="avoiding" />
      <KeyboardStickyView testID="sticky" className="box-none" />
      <SafeAreaView testID="safe" />
    </>,
  );
  for (const name of ["marker", "gestures", "avoiding", "sticky", "safe"])
    expect([name, at(name).classList.contains("box")]).toEqual([name, true]);
  expect(at("marker").classList.contains("flex-1")).toBe(true);
});

it("cuts a text of one line after a letter, and one of two lines by the line clamp", () => {
  const at = render(
    <>
      <Text testID="one" numberOfLines={1} />
      <Text testID="two" numberOfLines={2} />
    </>,
  );
  const clamp = (name: string) => at(name).style.getPropertyValue("-webkit-line-clamp");
  expect([at("one").className, clamp("one")]).toEqual([expect.stringContaining("one-line"), ""]);
  expect([at("two").classList.contains("one-line"), clamp("two")]).toEqual([false, "2"]);
});
