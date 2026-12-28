/** @jsxImportSource react */
import { keyboardCommand } from "./keyboard-command";

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { T3KeyboardCommands } from "./T3KeyboardCommands";

it("routes shortcuts once, prioritizes the palette and releases the window on unmount", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const calls: string[] = [];
  const draw = (palette: boolean) =>
    act(() =>
      root.render(
        <T3KeyboardCommands
          enabledCommands={["commandPalette", "copyThreadReference", "thread.jump.2"]}
          onCommand={(command) => calls.push(command)}
        >
          {palette && (
            <T3KeyboardCommands
              enabledCommands={["commandPalette", "paletteNext", "paletteDismiss"]}
              onCommand={(command) => calls.push("inner-" + command)}
            />
          )}
        </T3KeyboardCommands>,
      ),
    );
  const press = (key: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key,
      cancelable: true,
      bubbles: true,
      ...options,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  try {
    draw(false);
    expect(press("k", { ctrlKey: true })).toBe(true);
    expect(press("k", { metaKey: true, isComposing: true })).toBe(false);
    expect(press("k", { ctrlKey: true, repeat: true })).toBe(false);
    expect(press("k", { ctrlKey: true, altKey: true })).toBe(false);
    expect(press("c", { ctrlKey: true })).toBe(false);
    expect(press("C", { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(press("2", { metaKey: true })).toBe(true);
    expect(press("3", { metaKey: true })).toBe(false);
    expect(press("ArrowDown")).toBe(false);
    draw(true);
    expect(press("ArrowDown")).toBe(true);
    expect(press("Escape")).toBe(true);
    expect(press("k", { metaKey: true })).toBe(true);
    draw(false);
    expect(press("Escape")).toBe(false);
    expect(press("k", { ctrlKey: true })).toBe(true);
    expect(calls).toEqual([
      "commandPalette",
      "copyThreadReference",
      "thread.jump.2",
      "inner-paletteNext",
      "inner-paletteDismiss",
      "inner-commandPalette",
      "commandPalette",
    ]);
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
  expect(press("k", { ctrlKey: true })).toBe(false);
});

it("honors remapped Latin keys and uses physical keys for non-Latin layouts", () => {
  expect(
    keyboardCommand({ key: "c", code: "KeyK", ctrlKey: true }, ["commandPalette"]),
  ).toBeUndefined();
  expect(keyboardCommand({ key: "\u314f", code: "KeyK", ctrlKey: true }, ["commandPalette"])).toBe(
    "commandPalette",
  );
  expect(
    keyboardCommand({ key: "k", ctrlKey: true, defaultPrevented: true }, ["commandPalette"]),
  ).toBeUndefined();
});
