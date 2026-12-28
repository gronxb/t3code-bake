import { useEffect, useEffectEvent, type PropsWithChildren } from "react";
import { target, isDesktop } from "../platform/host-platform";
import { keyboardCommand } from "./keyboard-command";
import { View } from "../platform/views";

import type { HardwareKeyboardCommand } from "../features/keyboard/hardwareKeyboardCommands";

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
    const platform = target === "web" ? navigator.platform : "";
    const host =
      target === "macos" || /^Mac|^iP/.test(platform)
        ? "macos"
        : target === "windows" || /^(Win|Linux)/.test(platform)
          ? "windows"
          : undefined;
    const command = keyboardCommand(event, props.enabledCommands, host);
    if (!command) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    props.onCommand(command);
  };
  const onWindowKey = useEffectEvent(dispatch);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen even with no field focused, capturing palette commands before the workspace
  useEffect(() => {
    if (target !== "web") return;
    const listener = (event: KeyboardEvent) => onWindowKey(event);
    window.addEventListener("keydown", listener, palette);
    return () => window.removeEventListener("keydown", listener, palette);
  }, [palette]);
  return (
    <View className="flex-1" onKeyDown={isDesktop && target !== "web" ? dispatch : undefined}>
      {props.children}
    </View>
  );
}
