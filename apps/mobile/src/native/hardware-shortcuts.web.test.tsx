/** @jsxImportSource react */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { useAndroidShortcuts } from "./T3KeyboardCommands";
import type { HardwareKeyboardCommand } from "../features/keyboard/hardwareKeyboardCommands";
import type { PropsWithChildren } from "react";

it("releases held hints and hands Android shortcuts to the palette and back", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const calls: string[] = [];
  const listeners = new Set<(name: string) => void>();
  let enabled: string[] = [];
  const bridge = {
    setCommands(commands: string[]) {
      enabled = commands;
    },
    onCommand(send: (name: string) => void) {
      listeners.add(send);
      return () => {
        listeners.delete(send);
      };
    },
  };
  function Scope(
    props: PropsWithChildren<{
      suspended?: boolean;
      enabledCommands: HardwareKeyboardCommand[];
      onCommand: (name: HardwareKeyboardCommand) => void;
    }>,
  ) {
    useAndroidShortcuts(props.suspended ? null : bridge, props.enabledCommands, props.onCommand);
    return props.children;
  }
  const send = (name: string) => {
    expect(listeners.size).toBe(1);
    for (const listener of listeners) listener(name);
  };
  const draw = (open: boolean) =>
    act(() =>
      root.render(
        <Scope
          suspended={open}
          enabledCommands={["thread.jump.1", "cycleHost"]}
          onCommand={(name) => calls.push(name)}
        >
          {open && (
            <Scope
              enabledCommands={["paletteDismiss", "thread.jump.1"]}
              onCommand={(name) => calls.push("inner-" + name)}
            />
          )}
        </Scope>,
      ),
    );
  try {
    draw(false);
    send("threadJumpHold");
    draw(true);
    expect(enabled).toEqual(["paletteDismiss", "thread.jump.1"]);
    send("cycleHost");
    send("threadJumpHold");
    send("thread.jump.1");
    send("threadJumpRelease");
    draw(false);
    send("cycleHost");
    expect(calls).toEqual([
      "threadJumpHold",
      "threadJumpRelease",
      "inner-thread.jump.1",
      "cycleHost",
    ]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(listeners.size).toBe(0);
});
