import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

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
