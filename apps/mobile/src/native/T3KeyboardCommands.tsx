import { Keyboard, NativeModuleRegistry } from "@bake-native/core";
import { useEffect, useEffectEvent, type PropsWithChildren } from "react";
import type { HardwareShortcuts } from "../../native/hardware-shortcuts/HardwareShortcuts.native";
import { target, isDesktop } from "../platform/host-platform";
import { isCompositionKey, jumpDigit, keyboardCommand } from "./keyboard-command";
import { View } from "../platform/views";

import type { HardwareKeyboardCommand } from "../features/keyboard/hardwareKeyboardCommands";

export function useMobileShortcuts(
  shortcuts: Pick<HardwareShortcuts, "onCommand" | "setCommands"> | null,
  enabledCommands: readonly HardwareKeyboardCommand[],
  onCommand: (command: HardwareKeyboardCommand) => void,
) {
  const palette = enabledCommands.includes("paletteDismiss");
  const report = useEffectEvent(onCommand);
  const onHardwareCommand = useEffectEvent((name: string) => {
    if (!shortcuts) return;
    if (name === "threadJumpHold" || name === "threadJumpRelease") {
      if (!palette) onCommand(name);
      return;
    }
    const command = enabledCommands.find((item) => item === name);
    if (command) onCommand(command);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the active workspace or palette owns the window's keyboard
  useEffect(() => {
    if (!shortcuts) return;
    let held = false;
    const cancel = shortcuts.onCommand((name) => {
      if (name === "threadJumpHold") held = !palette;
      if (name === "threadJumpRelease") held = false;
      onHardwareCommand(name);
    });
    return () => {
      cancel();
      if (held) report("threadJumpRelease");
    };
  }, [shortcuts, palette]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- let the host return unbound shortcuts to the focused editor
  useEffect(() => {
    shortcuts?.setCommands([...enabledCommands]);
  }, [shortcuts, enabledCommands]);
}

function shortcutHost() {
  const platform = import.meta.env.BAKE_TARGET === "web" ? navigator.platform : "";
  const host =
    target === "macos" || /^Mac|^iP/.test(platform)
      ? "macos"
      : target === "windows" || /^(Win|Linux)/.test(platform)
        ? "windows"
        : undefined;
  return host;
}

// Released 0.13 hosts can only receive events bubbling from a focused view.
const desktopKeys = isDesktop && target !== "web";
const windowKeyboard = Keyboard as typeof Keyboard & {
  addKeyListener?: (
    type: "keydown",
    listener: (
      event: Parameters<typeof keyboardCommand>[0] & {
        preventDefault(): void;
        stopPropagation(): void;
      },
    ) => void,
    options: { capture: boolean },
  ) => { remove(): void };
};

export function T3KeyboardCommands(
  props: PropsWithChildren<{
    readonly suspended?: boolean;
    readonly enabledCommands: ReadonlyArray<HardwareKeyboardCommand>;
    readonly onCommand: (command: HardwareKeyboardCommand) => void;
  }>,
) {
  const palette = props.enabledCommands.includes("paletteDismiss");
  const dispatch = (
    event: Parameters<typeof keyboardCommand>[0] & {
      preventDefault?: () => void;
      stopPropagation?: () => void;
    },
  ) => {
    if (props.suspended) return;
    const command = keyboardCommand(event, props.enabledCommands, shortcutHost());
    if (!command) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    props.onCommand(command);
  };
  const report = useEffectEvent(props.onCommand);
  const shortcuts =
    (target === "ios" || target === "android") && !props.suspended
      ? NativeModuleRegistry.get<HardwareShortcuts>("HardwareShortcuts")
      : null;
  useMobileShortcuts(shortcuts, props.enabledCommands, props.onCommand);
  const onWindowKey = useEffectEvent(dispatch);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen even with no field focused, capturing palette commands before the workspace
  useEffect(() => {
    if (desktopKeys && windowKeyboard.addKeyListener) {
      const subscription = windowKeyboard.addKeyListener("keydown", onWindowKey, {
        capture: palette,
      });
      return () => subscription.remove();
    }
    if (import.meta.env.BAKE_TARGET !== "web") return;
    const listener = (event: KeyboardEvent) => onWindowKey(event);
    window.addEventListener("keydown", listener, palette);
    return () => window.removeEventListener("keydown", listener, palette);
  }, [palette]);
  const hintsEnabled = !props.suspended && props.enabledCommands.includes("thread.jump.1");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track modifier release even if a field consumes the shortcut or the window loses focus
  useEffect(() => {
    if (import.meta.env.BAKE_TARGET !== "web" || !hintsEnabled) return;
    const host = shortcutHost();
    let held: string | undefined;
    const release = () => {
      if (!held) return;
      held = undefined;
      report("threadJumpRelease");
    };
    const down = (event: KeyboardEvent) => {
      const ctrl = event.key === "Control" && host !== "macos" && !event.metaKey;
      const meta = event.key === "Meta" && host !== "windows" && !event.ctrlKey;
      if (
        isCompositionKey(event) ||
        event.shiftKey ||
        event.altKey ||
        (event.ctrlKey && event.metaKey)
      ) {
        release();
      } else if (ctrl || meta) {
        if (!held && !event.repeat) {
          held = event.key;
          report("threadJumpHold");
        }
      } else if (!(held === "Control" ? event.ctrlKey : event.metaKey) || !jumpDigit(event)) {
        release();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === held) release();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", release);
      release();
    };
  }, [hintsEnabled]);
  return (
    <View
      className="flex-1"
      onKeyDown={desktopKeys && !windowKeyboard.addKeyListener ? dispatch : undefined}
    >
      {props.children}
    </View>
  );
}
