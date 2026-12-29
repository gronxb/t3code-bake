/** @jsxImportSource react */
import { keyboardCommand } from "./keyboard-command";

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { T3KeyboardCommands } from "./T3KeyboardCommands";

it("routes shortcuts once, prioritizes the palette and releases the window on unmount", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("BAKE_TARGET", "web");
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const calls: string[] = [];
  const draw = (palette: boolean) =>
    act(() =>
      root.render(
        <T3KeyboardCommands
          suspended={palette}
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
    expect(press("Process", { ctrlKey: true, code: "KeyK", keyCode: 229 })).toBe(false);
    expect(press("k", { ctrlKey: true, repeat: true })).toBe(false);
    expect(press("k", { ctrlKey: true, altKey: true })).toBe(false);
    expect(press("c", { ctrlKey: true })).toBe(false);
    expect(press("C", { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(press("2", { metaKey: true })).toBe(true);
    expect(press("3", { metaKey: true })).toBe(false);
    expect(press("ArrowDown")).toBe(false);
    draw(true);
    expect(press("Escape", { keyCode: 229 })).toBe(false);
    expect(press("C", { ctrlKey: true, shiftKey: true })).toBe(false);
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
    vi.unstubAllEnvs();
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

it("uses the host shortcut modifier and accepts top-row digits on alternate layouts", () => {
  expect(keyboardCommand({ key: "k", ctrlKey: true }, ["commandPalette"], "macos")).toBeUndefined();
  expect(
    keyboardCommand({ key: "k", metaKey: true }, ["commandPalette"], "windows"),
  ).toBeUndefined();
  expect(keyboardCommand({ key: "k", metaKey: true }, ["commandPalette"], "macos")).toBe(
    "commandPalette",
  );
  expect(
    keyboardCommand({ key: "&", code: "Digit1", ctrlKey: true }, ["thread.jump.1"], "windows"),
  ).toBe("thread.jump.1");
  expect(
    keyboardCommand(
      { key: "2", code: "Digit1", ctrlKey: true },
      ["thread.jump.1", "thread.jump.2"],
      "windows",
    ),
  ).toBe("thread.jump.2");
  expect(
    keyboardCommand(
      { key: "&", code: "Digit1", ctrlKey: true, shiftKey: true },
      ["thread.jump.1"],
      "windows",
    ),
  ).toBeUndefined();
});

it("keeps hints through jumps and releases them when the workspace loses the keyboard", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("BAKE_TARGET", "web");
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const calls: string[] = [];
  const draw = (enabled = true, suspended = false) =>
    act(() =>
      root.render(
        <T3KeyboardCommands
          suspended={suspended}
          enabledCommands={enabled ? ["thread.jump.1", "thread.jump.2"] : []}
          onCommand={(command) => calls.push(command)}
        />,
      ),
    );
  const key = (name: string, type = "keydown", options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent(type, {
      key: name,
      ctrlKey: type === "keydown",
      cancelable: true,
      ...options,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  try {
    draw(false);
    key("Control");
    draw();
    key("Control", "keydown", { isComposing: true });
    key("Control", "keydown", { keyCode: 229 });
    key("Control", "keydown", { shiftKey: true });
    expect(calls).toEqual([]);
    expect(key("Control")).toBe(false);
    key("Control", "keydown", { repeat: true });
    expect(key("&", "keydown", { code: "Digit1" })).toBe(true);
    key("&", "keyup", { ctrlKey: true });
    key("2");
    expect(calls).toEqual(["threadJumpHold", "thread.jump.1", "thread.jump.2"]);
    key("Control", "keyup");
    key("Control");
    key("c");
    key("Control", "keyup");
    key("Control");
    window.dispatchEvent(new Event("blur"));
    key("Control");
    draw(true, true);
    key("Control");
    draw();
    key("Control");
    draw(false);
    draw();
    key("Control");
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
  expect(calls.slice(3)).toEqual([
    "threadJumpRelease",
    ...Array.from({ length: 5 }, () => ["threadJumpHold", "threadJumpRelease"]).flat(),
  ]);
});
